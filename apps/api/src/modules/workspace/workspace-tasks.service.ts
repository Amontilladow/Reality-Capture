import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger, Optional } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { localNow } from './priority-rules';
import { canDelegateTasks, canSeeAllProjectTasks, ASSIGNEE_TASK_STATUSES, TASK_STATUS_LABEL, type TaskStatus, type TaskUpdate } from '@engineeringos/types';
import { NotificationsService } from '../notifications/notifications.service';
import { nextDueDate, resetSteps, type RepeatRule, type TaskStep } from './task-repeat-rules';
import { WorkspacePreferencesService } from './workspace-preferences.service';
import type { CreateUserTaskDto, UpdateUserTaskDto, CreateTaskUpdateDto } from './dto/workspace.dto';

// The caller's personal tasks and reminders: create, edit, delete, delegate
// to a colleague, repeat, and the answers/status history on a delegated
// task. Scoped to the caller's company (withTenant + RLS) and to tasks they
// own or assigned (the Technical Manager / Super Admin may also read every
// task on a project they can open).

/** One user_tasks row as getTask returns it (camel-cased by the database driver). */
export type WorkspaceTaskRow = {
  id: string; kind: 'task' | 'reminder'; title: string; description: string | null; notes: string | null;
  dueDate: string | null; dueTime: string | null; priority: string; status: TaskStatus; completedAt: Date | null;
  projectId: string | null; projectName: string | null; linkedType: string | null; linkedId: string | null; createdAt: Date; updatedAt: Date;
  color: string | null; pinned: boolean; remindMinutes: number | null; repeatRule: RepeatRule | null; steps: TaskStep[] | null; sourceUrl: string | null;
  mine: boolean; assigneeId: string; assigneeName: string | null; assignedById: string | null; assignedByName: string | null;
  /** The latest answer or status change (migration 135), so a list shows what was last said without opening the task. */
  lastUpdateMessage: string | null; lastUpdateStatus: TaskStatus | null; lastUpdateAt: Date | null; lastUpdateBy: string | null;
};

/** Fields the person a task was given to may still send with PATCH: their own status (logged in the history), their own
 *  colour and pin, and ticking the steps the assigner wrote. Everything else is the assigner's. */
const RECEIVED_TASK_FIELDS: ReadonlySet<string> = new Set(['status', 'color', 'pinned', 'steps']);

/** True when the only difference is which steps are ticked: same steps, same words, same order. */
export function onlyTicksChanged(before: TaskStep[], after: { text: string; done: boolean }[]): boolean {
  return before.length === after.length && before.every((b, i) => b.text.trim() === after[i].text.trim());
}

@Injectable()
export class WorkspaceTasksService {
  private readonly logger = new Logger(WorkspaceTasksService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly preferences: WorkspacePreferencesService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /** The columns every task read returns (same shape for the caller's own list, one task, and the project overview). */
  private taskColumns(sql: TransactionSql, userId: string) {
    return sql`
      t.id, t.kind, t.title, t.description, t.notes, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
      to_char(t.due_time, 'HH24:MI') AS due_time, t.priority, t.status, t.completed_at,
      t.project_id, p.name AS project_name, t.linked_type, t.linked_id, t.created_at, t.updated_at,
      t.color, t.pinned, t.remind_minutes, t.repeat_rule, t.steps, t.source_url,
      (t.user_id = ${userId}) AS mine, t.user_id AS assignee_id, TRIM(au.first_name || ' ' || au.last_name) AS assignee_name,
      t.assigned_by AS assigned_by_id, TRIM(bu.first_name || ' ' || bu.last_name) AS assigned_by_name,
      lu.message AS last_update_message, lu.status_to AS last_update_status, lu.created_at AS last_update_at, lu.author_name AS last_update_by
    `;
  }

  private taskJoins(sql: TransactionSql) {
    return sql`
      LEFT JOIN projects p ON p.id = t.project_id
      LEFT JOIN users au ON au.id = t.user_id
      LEFT JOIN users bu ON bu.id = t.assigned_by
      LEFT JOIN LATERAL (
        SELECT u.message, u.status_to, u.created_at, TRIM(uu.first_name || ' ' || uu.last_name) AS author_name
        FROM user_task_updates u LEFT JOIN users uu ON uu.id = u.author_id
        WHERE u.task_id = t.id ORDER BY u.created_at DESC LIMIT 1
      ) lu ON true
    `;
  }

  async listTasks(companyId: string, userId: string, q: { status?: string; kind?: string; projectId?: string }) {
    return this.db.withTenant(companyId, (sql) => sql`
      SELECT ${this.taskColumns(sql, userId)}
      FROM user_tasks t ${this.taskJoins(sql)}
      WHERE t.company_id = ${companyId} AND (t.user_id = ${userId} OR t.assigned_by = ${userId})
        AND (${q.status ?? null}::text IS NULL OR t.status = ${q.status ?? null})
        AND (${q.kind ?? null}::text IS NULL OR t.kind = ${q.kind ?? null})
        AND (${q.projectId ?? null}::uuid IS NULL OR t.project_id = ${q.projectId ?? null})
      ORDER BY (t.status = 'done'), t.pinned DESC, t.due_date NULLS LAST, t.due_time NULLS LAST, t.created_at DESC
      LIMIT 500
    `);
  }

  /**
   * Every task on a project, whoever made it and whoever it was given to, for the Technical Manager and the Super Admin
   * (owner decision, 23 Dec 2026). Reminders stay private to their owner. Without a project id: every project the caller
   * can open (the Super Admin: all of the company's; a Technical Manager: the ones they are on or were granted).
   * The role is checked here, not only in the web app.
   */
  async listProjectTasks(companyId: string, userId: string, callerRole: CompanyRole | undefined, q: { projectId?: string; status?: string }) {
    if (!canSeeAllProjectTasks(callerRole)) {
      throw new ForbiddenException({ code: 'TASK_OVERSIGHT_NOT_ALLOWED', message: 'Only the Technical Manager and the Super Admin can see every task on a project.' });
    }
    const allProjects = this.projectAccess ? this.projectAccess.hasAllProjectsAccess(callerRole as CompanyRole) : callerRole === 'super_admin'; // defined: canSeeAllProjectTasks() is false without a role
    return this.db.withTenant(companyId, (sql) => sql`
      SELECT ${this.taskColumns(sql, userId)}
      FROM user_tasks t ${this.taskJoins(sql)}
      WHERE t.company_id = ${companyId} AND t.kind = 'task' AND t.project_id IS NOT NULL
        AND (${q.projectId ?? null}::uuid IS NULL OR t.project_id = ${q.projectId ?? null})
        AND (${q.status ?? null}::text IS NULL OR t.status = ${q.status ?? null})
        AND (${allProjects} OR t.project_id IN (
          SELECT pm.project_id FROM project_members pm WHERE pm.user_id = ${userId}
          UNION SELECT g.project_id FROM project_permission_grants g WHERE g.user_id = ${userId}
        ))
      ORDER BY (t.status = 'done'), (t.status = 'blocked') DESC, t.due_date NULLS LAST, t.due_time NULLS LAST, t.created_at DESC
      LIMIT 1000
    `);
  }

  /** Who may be given a task by the caller: not another company, not an inactive user, and (when the task is on a project) only someone who can work on that project. */
  private async assertCanDelegateTo(sql: TransactionSql, companyId: string, callerId: string, callerRole: CompanyRole | undefined, assigneeId: string, projectId: string | null | undefined) {
    if (assigneeId === callerId) return;
    if (!canDelegateTasks(callerRole)) throw new ForbiddenException({ code: 'TASK_DELEGATION_NOT_ALLOWED', message: 'Your position can receive tasks but cannot assign them to other people.' });
    const [u] = await sql`SELECT 1 FROM users WHERE id = ${assigneeId} AND company_id = ${companyId} AND is_active = true`;
    if (!u) throw new BadRequestException('The person you are assigning this task to was not found in your company.');
    if (projectId && this.projectAccess && !(await this.projectAccess.isAssignableUser(companyId, projectId, assigneeId))) {
      throw new BadRequestException('That person is not on this project, so the task cannot be assigned to them.');
    }
  }

  private async notifyAssigned(companyId: string, assignerId: string, assigneeId: string, task: WorkspaceTaskRow) {
    if (!this.notifications || assigneeId === assignerId) return;
    try {
      await this.notifications.create(companyId, {
        userId: assigneeId,
        type: 'task_assigned',
        title: `Task assigned to you: ${task.title}`,
        body: task.dueDate ? `Due ${task.dueDate}` : null,
        resourceType: 'user_task',
        resourceId: task.id,
        projectId: task.projectId,
        createdBy: assignerId,
      });
    } catch (e) {
      this.logger.warn(`Task assignment notification failed: ${(e as Error).message}`);
    }
  }

  async createTask(companyId: string, userId: string, dto: CreateUserTaskDto, callerRole?: CompanyRole) {
    const assigneeId = dto.assigneeId && dto.assigneeId !== userId ? dto.assigneeId : userId;
    const result = await this.db.withTenant(companyId, async (sql) => {
      if (dto.projectId) await this.assertProjectInCompany(sql, companyId, dto.projectId);
      await this.assertCanDelegateTo(sql, companyId, userId, callerRole, assigneeId, dto.projectId);
      const status = dto.status ?? 'todo';
      const [row] = await sql`
        INSERT INTO user_tasks (company_id, user_id, project_id, kind, title, description, notes, due_date, due_time,
                                priority, status, completed_at, linked_type, linked_id, color, pinned, remind_minutes, repeat_rule, steps, source_url, assigned_by)
        VALUES (${companyId}, ${assigneeId}, ${dto.projectId ?? null}, ${dto.kind ?? 'task'}, ${dto.title.trim()},
                ${dto.description ?? null}, ${dto.notes ?? null}, ${dto.dueDate ?? null}, ${dto.dueTime ?? null},
                ${dto.priority ?? 'medium'}, ${status}, ${status === 'done' ? sql`NOW()` : null},
                ${dto.linkedType ?? null}, ${dto.linkedId ?? null},
                ${dto.color ?? null}, ${dto.pinned ?? false}, ${dto.remindMinutes ?? null},
                ${dto.repeatRule ?? null}, ${sql.json(dto.steps ?? [])}, ${dto.sourceUrl ?? null}, ${assigneeId === userId ? null : userId})
        RETURNING id
      `;
      return this.getTask(sql, companyId, userId, row.id);
    });
    if (assigneeId !== userId) await this.notifyAssigned(companyId, userId, assigneeId, result);
    return result;
  }

  async updateTask(companyId: string, userId: string, id: string, dto: UpdateUserTaskDto, callerRole?: CompanyRole) {
    // Resolved before the transaction opens (it reads preferences on its own connection); only needed when ticking done.
    const tz = dto.status === 'done' ? await this.preferences.resolveTimeZone(companyId, userId) : 'UTC';
    let reassignedTo: string | null = null;
    let statusChanged: TaskStatus | null = null;
    const after = await this.db.withTenant(companyId, async (sql) => {
      const before = await this.getTask(sql, companyId, userId, id); // 404 unless the caller owns it or delegated it
      // A task someone else gave you is not yours to rewrite (owner, 23 Dec 2026): you report on it with an answer and a
      // status (POST /me/tasks/:id/updates). Here you may only move its status, colour or pin, and tick its steps.
      const receivedOnly = Boolean(before.assigneeId === userId && before.assignedById && before.assignedById !== userId);
      if (receivedOnly) {
        const blocked = (Object.keys(dto) as (keyof UpdateUserTaskDto)[]).filter((k) => dto[k] !== undefined && !RECEIVED_TASK_FIELDS.has(k));
        const stepsRewritten = dto.steps !== undefined && !onlyTicksChanged(before.steps ?? [], dto.steps);
        if (blocked.length > 0 || stepsRewritten) throw new ForbiddenException({ code: 'TASK_ASSIGNED_BY_OTHER', message: 'This task was assigned to you, so only the person who assigned it can change it. Post your answer and status on the task instead.' });
      }
      if (dto.projectId) await this.assertProjectInCompany(sql, companyId, dto.projectId);
      let newAssignee = before.assigneeId;
      if (dto.assigneeId && dto.assigneeId !== before.assigneeId) {
        await this.assertCanDelegateTo(sql, companyId, userId, callerRole, dto.assigneeId, dto.projectId !== undefined ? dto.projectId : before.projectId);
        newAssignee = dto.assigneeId;
        if (newAssignee !== userId) reassignedTo = newAssignee;
      }
      // Sent fields only: the validated DTO declares every property, so an
      // omitted one is undefined (keep it), while null clears it.
      const has = (k: keyof UpdateUserTaskDto) => dto[k] !== undefined;
      await sql`
        UPDATE user_tasks SET
          title       = CASE WHEN ${has('title')} THEN ${dto.title?.trim() ?? null} ELSE title END,
          description = CASE WHEN ${has('description')} THEN ${dto.description ?? null} ELSE description END,
          notes       = CASE WHEN ${has('notes')} THEN ${dto.notes ?? null} ELSE notes END,
          kind        = CASE WHEN ${has('kind')} THEN ${dto.kind ?? 'task'} ELSE kind END,
          due_date    = CASE WHEN ${has('dueDate')} THEN ${dto.dueDate ?? null}::date ELSE due_date END,
          due_time    = CASE WHEN ${has('dueTime')} THEN ${dto.dueTime ?? null}::time ELSE due_time END,
          priority    = CASE WHEN ${has('priority')} THEN ${dto.priority ?? 'medium'} ELSE priority END,
          color       = CASE WHEN ${has('color')} THEN ${dto.color ?? null} ELSE color END,
          pinned      = CASE WHEN ${has('pinned')} THEN ${dto.pinned ?? false} ELSE pinned END,
          remind_minutes = CASE WHEN ${has('remindMinutes')} THEN ${dto.remindMinutes ?? null}::smallint ELSE remind_minutes END,
          repeat_rule = CASE WHEN ${has('repeatRule')} THEN ${dto.repeatRule ?? null} ELSE repeat_rule END,
          steps       = CASE WHEN ${has('steps')} THEN ${sql.json(dto.steps ?? [])}::jsonb ELSE steps END,
          source_url  = CASE WHEN ${has('sourceUrl')} THEN ${dto.sourceUrl ?? null} ELSE source_url END,
          project_id  = CASE WHEN ${has('projectId')} THEN ${dto.projectId ?? null}::uuid ELSE project_id END,
          user_id     = ${newAssignee}::uuid,
          assigned_by = ${newAssignee === before.assigneeId ? (before.assignedById ?? null) : (newAssignee === userId ? null : (before.assignedById ?? userId))}::uuid,
          reminded_for = CASE WHEN ${newAssignee !== before.assigneeId} THEN NULL ELSE reminded_for END,
          status      = CASE WHEN ${has('status')} THEN ${dto.status ?? 'todo'} ELSE status END,
          completed_at = CASE WHEN ${has('status')} THEN (CASE WHEN ${dto.status ?? null} = 'done' THEN COALESCE(completed_at, NOW()) ELSE NULL END) ELSE completed_at END,
          updated_at  = NOW()
        WHERE id = ${id} AND company_id = ${companyId} AND (user_id = ${userId} OR assigned_by = ${userId})
      `;
      const after = await this.getTask(sql, companyId, userId, id);
      // A status change on a delegated task goes into its history, whoever made it, so the other person sees it.
      if (before.status !== after.status && after.assignedById) {
        await sql`
          INSERT INTO user_task_updates (company_id, task_id, author_id, status_from, status_to, message)
          VALUES (${companyId}, ${id}, ${userId}, ${before.status}, ${after.status}, NULL)
        `;
        statusChanged = after.status;
      }
      // Ticking a repeating task done creates the next one (once: only on the change to done).
      if (before.status !== 'done' && after.status === 'done' && after.repeatRule && after.dueDate) {
        await this.createNextOccurrence(sql, companyId, after.assigneeId, { ...after, dueDate: after.dueDate, repeatRule: after.repeatRule }, localNow(tz).today);
      }
      return after;
    });
    if (reassignedTo) await this.notifyAssigned(companyId, userId, reassignedTo, after);
    else if (statusChanged) await this.notifyTaskUpdate(companyId, userId, after, statusChanged, null);
    return after;
  }

  /** The follow-up copy of a repeating task: same details, next due date, back to "to do", steps unticked, reminder re-armed. */
  private async createNextOccurrence(sql: TransactionSql, companyId: string, userId: string, t: WorkspaceTaskRow & { dueDate: string; repeatRule: RepeatRule }, today: string) {
    const due = nextDueDate(t.dueDate, t.repeatRule, today);
    await sql`
      INSERT INTO user_tasks (company_id, user_id, project_id, kind, title, description, notes, due_date, due_time,
                              priority, status, linked_type, linked_id, color, pinned, remind_minutes, repeat_rule, steps, source_url, assigned_by)
      VALUES (${companyId}, ${userId}, ${t.projectId ?? null}, ${t.kind}, ${t.title}, ${t.description ?? null}, ${t.notes ?? null},
              ${due}::date, ${t.dueTime ?? null}::time, ${t.priority}, 'todo', ${t.linkedType ?? null}, ${t.linkedId ?? null},
              ${t.color ?? null}, ${t.pinned ?? false}, ${t.remindMinutes ?? null}, ${t.repeatRule}, ${sql.json(resetSteps(t.steps ?? []))}, ${t.sourceUrl ?? null}, ${t.assignedById ?? null})
    `;
  }

  async deleteTask(companyId: string, userId: string, id: string) {
    return this.db.withTenant(companyId, async (sql) => {
      const before = await this.getTask(sql, companyId, userId, id);
      if (before.assigneeId === userId && before.assignedById && before.assignedById !== userId) {
        throw new ForbiddenException({ code: 'TASK_ASSIGNED_BY_OTHER', message: 'This task was assigned to you, so only the person who assigned it can delete it. Mark it done instead.' });
      }
      const rows = await sql`DELETE FROM user_tasks WHERE id = ${id} AND company_id = ${companyId} AND (user_id = ${userId} OR assigned_by = ${userId}) RETURNING id`;
      if (rows.length === 0) throw new NotFoundException('Task not found');
      await sql`DELETE FROM saved_items WHERE item_type = 'task' AND item_id = ${id}`;
      return { id };
    });
  }

  private async getTask(sql: TransactionSql, companyId: string, userId: string, id: string): Promise<WorkspaceTaskRow> {
    const [row] = await sql<WorkspaceTaskRow[]>`
      SELECT ${this.taskColumns(sql, userId)}
      FROM user_tasks t ${this.taskJoins(sql)}
      WHERE t.id = ${id} AND t.company_id = ${companyId} AND (t.user_id = ${userId} OR t.assigned_by = ${userId})
    `;
    if (!row) throw new NotFoundException('Task not found');
    return row;
  }

  /** A task the caller may read: their own, one they assigned, or (Technical Manager / Super Admin) any task on a project they can open. */
  private async getReadableTask(sql: TransactionSql, companyId: string, userId: string, callerRole: CompanyRole | undefined, id: string): Promise<WorkspaceTaskRow> {
    const [row] = await sql<WorkspaceTaskRow[]>`
      SELECT ${this.taskColumns(sql, userId)}
      FROM user_tasks t ${this.taskJoins(sql)}
      WHERE t.id = ${id} AND t.company_id = ${companyId}
    `;
    if (!row) throw new NotFoundException('Task not found');
    if (row.assigneeId === userId || row.assignedById === userId) return row;
    if (canSeeAllProjectTasks(callerRole) && row.kind === 'task' && row.projectId && this.projectAccess
      && (await this.projectAccess.canAccessProject({ companyId, id: userId, companyRole: callerRole as CompanyRole }, row.projectId))) return row;
    throw new NotFoundException('Task not found');
  }

  // ── Answers and status updates (migration 135) ───────────────────────────

  /** The task's history: every answer and status change, oldest first. */
  async listTaskUpdates(companyId: string, userId: string, callerRole: CompanyRole | undefined, id: string): Promise<{ task: WorkspaceTaskRow; updates: TaskUpdate[] }> {
    return this.db.withTenant(companyId, async (sql) => {
      const task = await this.getReadableTask(sql, companyId, userId, callerRole, id);
      const updates = await sql<TaskUpdate[]>`
        SELECT u.id, u.task_id, u.author_id, TRIM(au.first_name || ' ' || au.last_name) AS author_name,
               CASE WHEN u.author_id = ${task.assigneeId} THEN 'assignee' WHEN u.author_id = ${task.assignedById ?? null}::uuid THEN 'assigner' ELSE 'other' END AS author_role,
               u.status_from, u.status_to, u.message, u.created_at
        FROM user_task_updates u LEFT JOIN users au ON au.id = u.author_id
        WHERE u.task_id = ${id} AND u.company_id = ${companyId}
        ORDER BY u.created_at, u.id
      `;
      return { task, updates };
    });
  }

  /**
   * Post an answer and/or a new status. The person the task was given to reports In progress, Blocked or Done with
   * their answer; the person who assigned it can reply and set any status (for example back to In progress). The
   * Technical Manager and Super Admin read the history but do not post on other people's tasks.
   */
  async addTaskUpdate(companyId: string, userId: string, id: string, dto: CreateTaskUpdateDto) {
    const message = dto.message?.trim() || null;
    const statusTo = (dto.status ?? null) as TaskStatus | null;
    if (!message && !statusTo) throw new BadRequestException('Write an answer or choose a status.');
    const tz = statusTo === 'done' ? await this.preferences.resolveTimeZone(companyId, userId) : 'UTC';
    const result = await this.db.withTenant(companyId, async (sql) => {
      const before = await this.getTask(sql, companyId, userId, id); // 404 unless the caller does it or assigned it
      const isAssignee = before.assigneeId === userId && before.assignedById && before.assignedById !== userId;
      if (isAssignee && statusTo && !(ASSIGNEE_TASK_STATUSES as readonly string[]).includes(statusTo)) {
        throw new BadRequestException('Choose In progress, Blocked or Done.');
      }
      const changed = statusTo && statusTo !== before.status ? statusTo : null;
      if (!message && !changed) throw new BadRequestException(`The task is already ${TASK_STATUS_LABEL[before.status].toLowerCase()}.`);
      if (changed) {
        await sql`
          UPDATE user_tasks SET status = ${changed},
            completed_at = CASE WHEN ${changed} = 'done' THEN COALESCE(completed_at, NOW()) ELSE NULL END, updated_at = NOW()
          WHERE id = ${id} AND company_id = ${companyId}
        `;
      }
      await sql`
        INSERT INTO user_task_updates (company_id, task_id, author_id, status_from, status_to, message)
        VALUES (${companyId}, ${id}, ${userId}, ${changed ? before.status : null}, ${changed}, ${message})
      `;
      const after = await this.getTask(sql, companyId, userId, id);
      if (changed === 'done' && before.status !== 'done' && after.repeatRule && after.dueDate) {
        await this.createNextOccurrence(sql, companyId, after.assigneeId, { ...after, dueDate: after.dueDate, repeatRule: after.repeatRule }, localNow(tz).today);
      }
      return { before, after, changed };
    });
    await this.notifyTaskUpdate(companyId, userId, result.after, result.changed, message);
    return result.after;
  }

  /** Tell the other person on a delegated task about an answer or status change (same channels as "Task assigned to you"). */
  private async notifyTaskUpdate(companyId: string, authorId: string, task: WorkspaceTaskRow, statusTo: TaskStatus | null, message: string | null) {
    if (!this.notifications || !task.assignedById || task.assignedById === task.assigneeId) return;
    const recipient = authorId === task.assigneeId ? task.assignedById : authorId === task.assignedById ? task.assigneeId : null;
    if (!recipient) return;
    const who = (authorId === task.assigneeId ? task.assigneeName : task.assignedByName) || 'Someone';
    const what = statusTo ? `marked "${task.title}" ${TASK_STATUS_LABEL[statusTo]}` : `answered on "${task.title}"`;
    try {
      await this.notifications.create(companyId, {
        userId: recipient,
        type: 'task_updated',
        title: `${who} ${what}`,
        body: message ? (message.length > 280 ? `${message.slice(0, 277)}...` : message) : null,
        resourceType: 'user_task',
        resourceId: task.id,
        projectId: task.projectId,
        createdBy: authorId,
        actionRequired: authorId === task.assigneeId && (statusTo === 'blocked' || statusTo === 'done'),
      });
    } catch (e) {
      this.logger.warn(`Task update notification failed: ${(e as Error).message}`);
    }
  }

  private async assertProjectInCompany(sql: TransactionSql, companyId: string, projectId: string) {
    const [p] = await sql`SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
    if (!p) throw new NotFoundException('Project not found');
  }
}
