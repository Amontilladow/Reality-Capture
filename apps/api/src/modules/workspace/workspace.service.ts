import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger, Optional } from '@nestjs/common';
import type { CompanyRole, AgendaItem, WorkspacePreferences } from '@engineeringos/types';

export type { AgendaCategory, AgendaItem, WorkspacePreferences } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { rankItems, localNow, isValidTimeZone, dayDiff, zonedMidnightUtc, type WorkItem, type Priority } from './priority-rules';
import { CalendarIntegrationService, CALENDAR_PROVIDERS, type CalendarProvider } from '../workforce/calendar-integration/calendar-integration.service';
import { canDelegateTasks, canSeeAllProjectTasks, ASSIGNEE_TASK_STATUSES, TASK_STATUS_LABEL, type TaskStatus, type TaskUpdate } from '@engineeringos/types';
import { NotificationsService } from '../notifications/notifications.service';
import { nextDueDate, resetSteps, type RepeatRule, type TaskStep } from './task-repeat-rules';
import type { CreateUserTaskDto, UpdateUserTaskDto, SaveItemDto, UpdatePreferencesDto, CreateTaskUpdateDto } from './dto/workspace.dto';

// The user's own workspace: personal tasks and reminders, saved items, a
// calendar agenda, today's priorities, and search. Every query is scoped to
// the caller's company (withTenant + RLS) and, for personal data, to the
// caller's own user_id: nobody else can read or change them.
//
// Project records are read in place (never copied). Two access rules carry
// over from the project routes, since these /me routes sit outside the
// /projects/:id guards:
//   * a 'subcontractor' project member sees only RFIs on that project
//     (SubcontractorRfiAccessGuard's rule), and only RFIs they raised or
//     were assigned;
//   * project-wide deadlines (not just the caller's own) are only listed
//     for one project at a time, the one the caller is looking at.


const MANAGEMENT_ROLES: ReadonlySet<CompanyRole> = new Set<CompanyRole>([
  'super_admin', 'company_admin', 'chairman', 'general_manager', 'operations_manager', 'mep_general_manager',
  'civil_operations_manager', 'mep_operations_manager', 'it_manager', 'client_project_director', 'client_project_manager', 'technical_director',
  'engineering_manager', 'project_manager', 'project_director', 'commercial_manager', 'client_representative',
]);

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


const ISSUE_OPEN = ['open', 'assigned', 'in_progress', 'waiting_for_information', 'reopened'];
const DONE_STATES: Record<string, string[]> = {
  issue: ['closed', 'void', 'resolved', 'under_review'],
  rfi: ['answered', 'closed', 'void'],
  snag: ['fixed', 'verified', 'void'],
  qaqc: ['closed', 'pending_confirmation'],
  submittal: ['approved', 'approved_as_noted', 'revise_and_resubmit', 'rejected', 'void'],
  inspection: ['passed', 'passed_with_exceptions', 'failed', 'void'],
};

/** True when the only difference is which steps are ticked: same steps, same words, same order. */
export function onlyTicksChanged(before: TaskStep[], after: { text: string; done: boolean }[]): boolean {
  return before.length === after.length && before.every((b, i) => b.text.trim() === after[i].text.trim());
}

function toPriority(p: unknown): Priority | null {
  return p === 'critical' || p === 'high' || p === 'medium' || p === 'low' ? p : null;
}

@Injectable()
export class WorkspaceService {
  private readonly logger = new Logger(WorkspaceService.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly calendars?: CalendarIntegrationService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Connected calendars (Google / Outlook) ───────────────────────────────

  /**
   * The caller's connected-calendar events for [from, to] in their zone,
   * read live (never stored). A provider that fails is reported, not
   * thrown: the rest of the calendar still loads.
   */
  private async externalEvents(companyId: string, userId: string, from: string, to: string, tz: string) {
    const items: AgendaItem[] = [];
    const sources: { provider: CalendarProvider; ok: boolean }[] = [];
    if (!this.calendars) return { items, sources };
    const timeMin = zonedMidnightUtc(from, tz).toISOString();
    const timeMax = zonedMidnightUtc(addDay(to), tz).toISOString();
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const local = (iso: string) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
      return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
    };
    for (const provider of CALENDAR_PROVIDERS) {
      const status = await this.calendars.getStatus(companyId, userId, provider);
      if (!status.connected) continue;
      try {
        const events = await this.calendars.listEvents(companyId, userId, provider, timeMin, timeMax);
        sources.push({ provider, ok: true });
        for (const e of events) {
          const start = e.allDay ? { date: e.start.slice(0, 10), time: null as string | null } : local(e.start);
          if (start.date < from || start.date > to) continue;
          items.push({
            key: `event:${provider}:${e.id}`,
            source: 'event',
            id: e.id,
            category: 'meetings',
            provider,
            title: e.title,
            reference: null,
            date: start.date,
            time: start.time,
            endTime: !e.allDay && e.end ? local(e.end).time : null,
            location: e.location,
            url: e.url,
            status: 'scheduled',
            priority: null,
            done: false,
            mine: true,
            projectId: null,
            projectName: null,
          });
        }
      } catch (err) {
        // Never log token contents; the provider and the failure are enough.
        this.logger.warn(`Calendar ${provider} read failed for a user: ${(err as Error).message}`);
        sources.push({ provider, ok: false });
      }
    }
    return { items, sources };
  }

  // ── Preferences ──────────────────────────────────────────────────────────

  async getPreferences(companyId: string, userId: string, companyRole?: CompanyRole) {
    const [row] = await this.db.withTenant(companyId, (sql) => sql`
      SELECT preferences FROM users WHERE id = ${userId} AND company_id = ${companyId}
    `);
    const p = (row?.preferences ?? {}) as Record<string, unknown>;
    const prefs: WorkspacePreferences = {
      timezone: isValidTimeZone(p.timezone) ? p.timezone : null,
      clockFormat: p.clockFormat === '12h' || p.clockFormat === '24h' ? p.clockFormat : 'auto',
      perspective: p.dashboardPerspective === 'management' || p.dashboardPerspective === 'engineer' ? p.dashboardPerspective : 'auto',
    };
    return { ...prefs, defaultPerspective: companyRole && MANAGEMENT_ROLES.has(companyRole) ? 'management' : 'engineer' };
  }

  async updatePreferences(companyId: string, userId: string, dto: UpdatePreferencesDto, companyRole?: CompanyRole) {
    const patch: Record<string, unknown> = {};
    if (dto.timezone !== undefined) {
      if (dto.timezone !== null && !isValidTimeZone(dto.timezone)) throw new BadRequestException('Unknown time zone');
      patch.timezone = dto.timezone;
    }
    if (dto.clockFormat !== undefined) patch.clockFormat = dto.clockFormat;
    if (dto.perspective !== undefined) patch.dashboardPerspective = dto.perspective;
    await this.db.withTenant(companyId, (sql) => sql`
      UPDATE users SET preferences = preferences || ${sql.json(patch)}, updated_at = NOW()
      WHERE id = ${userId} AND company_id = ${companyId}
    `);
    return this.getPreferences(companyId, userId, companyRole);
  }

  /** The caller's timezone: their saved preference, else the browser's, else UTC. */
  async resolveTimeZone(companyId: string, userId: string, browserTz?: string): Promise<string> {
    const prefs = await this.getPreferences(companyId, userId);
    if (prefs.timezone) return prefs.timezone;
    if (isValidTimeZone(browserTz)) return browserTz;
    return 'UTC';
  }

  // ── Personal tasks and reminders ─────────────────────────────────────────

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
    const tz = dto.status === 'done' ? await this.resolveTimeZone(companyId, userId) : 'UTC';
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
    const tz = statusTo === 'done' ? await this.resolveTimeZone(companyId, userId) : 'UTC';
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

  // ── Saved items ──────────────────────────────────────────────────────────

  async listSaved(companyId: string, userId: string) {
    return this.db.withTenant(companyId, (sql) => sql`
      SELECT s.id, s.item_type, s.item_id, s.label, s.note, s.project_id, p.name AS project_name, s.created_at,
             CASE WHEN s.item_type = 'qaqc' THEN (SELECT q.record_type FROM qaqc_records q WHERE q.id = s.item_id) END AS record_type,
             -- A saved record that was deleted since (user test 19 Dec 2026:
             -- a saved issue opened a bare "Issue not found." page).
             CASE s.item_type
               WHEN 'issue' THEN NOT EXISTS (SELECT 1 FROM issues i WHERE i.id = s.item_id)
               WHEN 'rfi' THEN NOT EXISTS (SELECT 1 FROM rfis r WHERE r.id = s.item_id)
               WHEN 'snag' THEN NOT EXISTS (SELECT 1 FROM snag_items n WHERE n.id = s.item_id)
               WHEN 'qaqc' THEN NOT EXISTS (SELECT 1 FROM qaqc_records q WHERE q.id = s.item_id)
               ELSE FALSE
             END AS missing
      FROM saved_items s LEFT JOIN projects p ON p.id = s.project_id
      WHERE s.company_id = ${companyId} AND s.user_id = ${userId}
      ORDER BY s.created_at DESC
      LIMIT 500
    `);
  }

  async saveItem(companyId: string, userId: string, dto: SaveItemDto) {
    return this.db.withTenant(companyId, async (sql) => {
      // Only records the caller can already see may be saved: the record
      // must exist in their company (RLS) and, for a task, be their own.
      const label = await this.recordLabel(sql, companyId, userId, dto.itemType, dto.itemId);
      if (!label) throw new NotFoundException('Item not found');
      const [row] = await sql`
        INSERT INTO saved_items (company_id, user_id, project_id, item_type, item_id, label, note)
        VALUES (${companyId}, ${userId}, ${label.projectId}, ${dto.itemType}, ${dto.itemId}, ${label.label}, ${dto.note ?? null})
        ON CONFLICT (user_id, item_type, item_id) DO UPDATE SET note = COALESCE(EXCLUDED.note, saved_items.note), label = EXCLUDED.label
        RETURNING id, item_type, item_id, label, note, project_id, created_at
      `;
      return row;
    });
  }

  async removeSaved(companyId: string, userId: string, itemType: string, itemId: string) {
    return this.db.withTenant(companyId, async (sql) => {
      await sql`DELETE FROM saved_items WHERE company_id = ${companyId} AND user_id = ${userId} AND item_type = ${itemType} AND item_id = ${itemId}`;
      return { itemType, itemId };
    });
  }

  private async recordLabel(sql: TransactionSql, companyId: string, userId: string, type: string, id: string): Promise<{ label: string; projectId: string | null } | null> {
    const pick = async (q: Promise<readonly Record<string, unknown>[]>) => {
      const [r] = await q;
      return r ? { label: String(r.label), projectId: (r.projectId as string | null) ?? null } : null;
    };
    switch (type) {
      case 'issue': return pick(sql`SELECT project_id, concat_ws(' · ', issue_number, title) AS label FROM issues WHERE id = ${id} AND company_id = ${companyId}`);
      case 'rfi': return pick(sql`SELECT project_id, concat_ws(' · ', rfi_number, subject) AS label FROM rfis WHERE id = ${id} AND company_id = ${companyId}`);
      case 'snag': return pick(sql`SELECT project_id, concat_ws(' · ', snag_number, title) AS label FROM snag_items WHERE id = ${id} AND company_id = ${companyId}`);
      case 'qaqc': return pick(sql`SELECT project_id, concat_ws(' · ', record_number, subject) AS label FROM qaqc_records WHERE id = ${id} AND company_id = ${companyId}`);
      case 'submittal': return pick(sql`SELECT project_id, concat_ws(' · ', submittal_number, title) AS label FROM submittals WHERE id = ${id} AND company_id = ${companyId}`);
      case 'inspection': return pick(sql`SELECT project_id, concat_ws(' · ', inspection_number, title) AS label FROM qa_inspections WHERE id = ${id} AND company_id = ${companyId}`);
      case 'drawing': return pick(sql`SELECT project_id, concat_ws(' · ', drawing_number, drawing_title) AS label FROM site_drawings WHERE id = ${id} AND company_id = ${companyId}`);
      case 'task': return pick(sql`SELECT project_id, title AS label FROM user_tasks WHERE id = ${id} AND company_id = ${companyId} AND user_id = ${userId}`);
      default: return null;
    }
  }

  // ── Work assigned to or waiting on the caller ────────────────────────────

  private async subcontractorProjects(sql: TransactionSql, userId: string): Promise<string[]> {
    const rows = await sql`SELECT project_id FROM project_members WHERE user_id = ${userId} AND role = 'subcontractor'`;
    return rows.map((r) => r.projectId as string);
  }

  /** Every open item that is the caller's to act on, with dates in their timezone. */
  async myOpenWork(companyId: string, userId: string, tz: string, projectId?: string): Promise<WorkItem[]> {
    return this.db.withTenant(companyId, async (sql) => {
      const sub = await this.subcontractorProjects(sql, userId);
      const pid = projectId ?? null;
      const rows = await sql`
        SELECT * FROM (
          SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.status::text AS status, i.priority::text AS priority,
                 to_char(i.deadline AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS due_date, to_char(i.deadline AT TIME ZONE ${tz}, 'HH24:MI') AS due_time,
                 'assigned' AS relation, NULL AS record_type
          FROM issues i WHERE i.company_id = ${companyId} AND i.assigned_to = ${userId} AND i.status::text = ANY(${ISSUE_OPEN})
          UNION ALL
          SELECT 'issue', i.id, i.project_id, i.issue_number, i.title, i.status::text, i.priority::text,
                 to_char(i.deadline AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(i.deadline AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_review', NULL
          FROM issues i WHERE i.company_id = ${companyId} AND i.created_by = ${userId} AND i.status::text IN ('resolved', 'under_review')
            AND (i.assigned_to IS NULL OR i.assigned_to <> ${userId})
          UNION ALL
          SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, r.priority,
                 to_char(r.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(r.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_response', NULL
          FROM rfis r WHERE r.company_id = ${companyId} AND r.assigned_to = ${userId} AND r.status = 'open'
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority,
                 to_char(s.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(s.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'assigned', NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.assigned_to = ${userId} AND s.status = 'open'
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority,
                 to_char(s.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), NULL, 'awaiting_review', NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.created_by = ${userId} AND s.status = 'fixed'
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority,
                 to_char(q.due_date, 'YYYY-MM-DD'), NULL, 'assigned', q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.assigned_to = ${userId} AND q.status IN ('open', 'reopened')
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority,
                 to_char(q.due_date, 'YYYY-MM-DD'), NULL, 'awaiting_review', q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.issued_by = ${userId} AND q.status = 'pending_confirmation'
          UNION ALL
          SELECT 'submittal', m.id, m.project_id, m.submittal_number, m.title, m.status, m.priority,
                 to_char(m.due_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(m.due_date AT TIME ZONE ${tz}, 'HH24:MI'), 'awaiting_review', NULL
          FROM submittals m WHERE m.company_id = ${companyId} AND m.assigned_to = ${userId} AND m.status IN ('submitted', 'under_review')
          UNION ALL
          SELECT 'inspection', n.id, n.project_id, n.inspection_number, n.title, n.status, NULL,
                 to_char(n.inspection_date AT TIME ZONE ${tz}, 'YYYY-MM-DD'), to_char(n.inspection_date AT TIME ZONE ${tz}, 'HH24:MI'), 'assigned', NULL
          FROM qa_inspections n WHERE n.company_id = ${companyId} AND n.assigned_to = ${userId} AND n.status IN ('scheduled', 'in_progress')
        ) w
        WHERE (${pid}::uuid IS NULL OR w.project_id = ${pid})
          AND (w.source = 'rfi' OR NOT (w.project_id = ANY(${sub}::uuid[])))
        LIMIT 1000
      `;
      const tasks = await sql`
        SELECT t.id, t.kind, t.project_id, t.title, t.status, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
               to_char(t.due_time, 'HH24:MI') AS due_time
        FROM user_tasks t
        WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.status <> 'done'
          AND (${pid}::uuid IS NULL OR t.project_id = ${pid} OR t.project_id IS NULL)
        LIMIT 500
      `;
      const names = await this.projectNames(sql, companyId, [...rows, ...tasks].map((r) => r.projectId as string | null));
      const items: WorkItem[] = rows.map((r) => ({
        source: r.source as WorkItem['source'],
        id: r.id as string,
        projectId: r.projectId as string,
        projectName: names.get(r.projectId as string) ?? null,
        reference: (r.reference as string | null) ?? null,
        title: r.title as string,
        status: r.status as string,
        priority: toPriority(r.priority),
        dueDate: (r.dueDate as string | null) ?? null,
        // Midnight on a date-only field means "no time given".
        dueTime: r.dueTime && r.dueTime !== '00:00' ? (r.dueTime as string) : null,
        relation: r.relation as WorkItem['relation'],
        recordType: (r.recordType as string | null) ?? null,
      }));
      for (const t of tasks) {
        items.push({
          source: t.kind === 'reminder' ? 'reminder' : 'task',
          id: t.id as string,
          projectId: (t.projectId as string | null) ?? null,
          projectName: t.projectId ? names.get(t.projectId as string) ?? null : null,
          reference: null,
          title: t.title as string,
          status: t.status as string,
          priority: toPriority(t.priority),
          dueDate: (t.dueDate as string | null) ?? null,
          dueTime: (t.dueTime as string | null) ?? null,
          relation: 'own',
        });
      }
      return items;
    });
  }

  private async projectNames(sql: TransactionSql, companyId: string, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (unique.length === 0) return new Map<string, string>();
    const rows = await sql`SELECT id, name FROM projects WHERE company_id = ${companyId} AND id = ANY(${unique}::uuid[])`;
    return new Map(rows.map((r) => [r.id as string, r.name as string]));
  }

  async priorities(companyId: string, userId: string, browserTz?: string, projectId?: string, limit = 7, now = new Date()) {
    const tz = await this.resolveTimeZone(companyId, userId, browserTz);
    const { today, time } = localNow(tz, now);
    const ranked = rankItems(await this.myOpenWork(companyId, userId, tz, projectId), today, time);
    return {
      timezone: tz,
      today,
      generatedAt: now.toISOString(),
      total: ranked.length,
      counts: {
        overdue: ranked.filter((r) => r.dueState === 'overdue').length,
        dueToday: ranked.filter((r) => r.dueState === 'today').length,
      },
      items: ranked.slice(0, limit),
    };
  }

  /** "My workspace": the caller's open work, grouped. */
  async workspace(companyId: string, userId: string, browserTz?: string, projectId?: string, now = new Date()) {
    const tz = await this.resolveTimeZone(companyId, userId, browserTz);
    const { today, time } = localNow(tz, now);
    const ranked = rankItems(await this.myOpenWork(companyId, userId, tz, projectId), today, time);
    const recent = await this.db.withTenant(companyId, (sql) => sql`
      SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.updated_at AS at
      FROM issues i WHERE i.company_id = ${companyId} AND i.assigned_to = ${userId} AND i.status::text = ANY(${ISSUE_OPEN})
        AND (${projectId ?? null}::uuid IS NULL OR i.project_id = ${projectId ?? null})
        AND i.updated_at > NOW() - INTERVAL '7 days'
      ORDER BY i.updated_at DESC LIMIT 5
    `);
    const pick = (f: (r: (typeof ranked)[number]) => boolean) => ranked.filter(f);
    return {
      timezone: tz,
      today,
      assigned: pick((r) => r.relation === 'assigned'),
      awaitingReview: pick((r) => r.relation === 'awaiting_review'),
      awaitingResponse: pick((r) => r.relation === 'awaiting_response'),
      dueToday: pick((r) => r.dueState === 'today'),
      overdue: pick((r) => r.dueState === 'overdue'),
      ownTasks: pick((r) => r.relation === 'own'),
      recentlyAssigned: recent,
    };
  }

  // ── Calendar ─────────────────────────────────────────────────────────────

  async agenda(companyId: string, userId: string, q: { from: string; to: string; projectId?: string; tz?: string }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from) || !/^\d{4}-\d{2}-\d{2}$/.test(q.to)) throw new BadRequestException('from and to must be YYYY-MM-DD');
    const span = dayDiff(q.from, q.to);
    if (span < 0 || span > 62) throw new BadRequestException('The range must be 0 to 62 days');
    const tz = await this.resolveTimeZone(companyId, userId, q.tz);
    const pid = q.projectId ?? null;
    // Provider calls run alongside, outside the transaction, so no database
    // connection is held while Google or Microsoft answer.
    const externalP = this.externalEvents(companyId, userId, q.from, q.to, tz);
    const base = await this.db.withTenant(companyId, async (sql) => {
      const sub = await this.subcontractorProjects(sql, userId);
      // The caller's own items across projects, plus (for the one project in
      // view) everyone's deadlines on it. A record's own dates are the only
      // source; nothing is copied into a calendar table.
      const rows = await sql`
        SELECT a.*, to_char(a.local_at, 'YYYY-MM-DD') AS local_date, to_char(a.local_at, 'HH24:MI') AS local_time FROM (
          SELECT 'issue' AS source, i.id, i.project_id, i.issue_number AS reference, i.title, i.status::text AS status, i.priority::text AS priority,
                 (i.deadline AT TIME ZONE ${tz}) AS local_at, i.assigned_to = ${userId} AS mine, NULL AS record_type
          FROM issues i WHERE i.company_id = ${companyId} AND i.deadline IS NOT NULL AND i.status::text <> 'void'
            AND (i.assigned_to = ${userId} OR i.project_id = ${pid})
          UNION ALL
          SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, r.priority, (r.due_date AT TIME ZONE ${tz}), r.assigned_to = ${userId}, NULL
          FROM rfis r WHERE r.company_id = ${companyId} AND r.due_date IS NOT NULL AND r.status <> 'void'
            AND (r.assigned_to = ${userId} OR r.created_by = ${userId} OR (r.project_id = ${pid} AND NOT (r.project_id = ANY(${sub}::uuid[]))))
          UNION ALL
          SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, s.priority, (s.due_date AT TIME ZONE ${tz}), s.assigned_to = ${userId}, NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND s.due_date IS NOT NULL AND s.status <> 'void'
            AND (s.assigned_to = ${userId} OR s.project_id = ${pid})
          UNION ALL
          SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.priority, q.due_date::timestamp, q.assigned_to = ${userId}, q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND q.due_date IS NOT NULL
            AND (q.assigned_to = ${userId} OR q.project_id = ${pid})
          UNION ALL
          SELECT 'submittal', m.id, m.project_id, m.submittal_number, m.title, m.status, m.priority, (m.due_date AT TIME ZONE ${tz}), m.assigned_to = ${userId}, NULL
          FROM submittals m WHERE m.company_id = ${companyId} AND m.due_date IS NOT NULL AND m.status <> 'void'
            AND (m.assigned_to = ${userId} OR m.project_id = ${pid})
          UNION ALL
          SELECT 'inspection', n.id, n.project_id, n.inspection_number, n.title, n.status, NULL, (n.inspection_date AT TIME ZONE ${tz}), n.assigned_to = ${userId}, NULL
          FROM qa_inspections n WHERE n.company_id = ${companyId} AND n.inspection_date IS NOT NULL AND n.status <> 'void'
            AND (n.assigned_to = ${userId} OR n.project_id = ${pid})
        ) a
        WHERE a.local_at >= ${q.from}::date AND a.local_at < (${q.to}::date + 1)
          AND (a.source = 'rfi' OR NOT (a.project_id = ANY(${sub}::uuid[])))
        ORDER BY a.local_at
        LIMIT 1000
      `;
      const tasks = await sql`
        SELECT t.id, t.kind, t.project_id, t.title, t.status, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date, to_char(t.due_time, 'HH24:MI') AS due_time,
               (t.assigned_by IS NOT NULL AND t.assigned_by <> t.user_id) AS received
        FROM user_tasks t
        WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.due_date BETWEEN ${q.from}::date AND ${q.to}::date
        ORDER BY t.due_date, t.due_time NULLS LAST
        LIMIT 500
      `;
      const names = await this.projectNames(sql, companyId, [...rows, ...tasks].map((r) => r.projectId as string | null));
      const items: AgendaItem[] = [];
      for (const r of rows) {
        // Formatted in SQL, already in the user's zone.
        const date = r.localDate as string;
        const hhmm = r.localTime as string;
        const source = r.source as AgendaItem['source'];
        const done = (DONE_STATES[source] ?? []).includes(r.status as string);
        items.push({
          key: `${source}:${r.id}`,
          source,
          id: r.id as string,
          category: source === 'inspection' ? 'inspections' : r.mine ? 'my_tasks' : 'project_deadlines',
          title: r.title as string,
          reference: (r.reference as string | null) ?? null,
          date,
          time: hhmm === '00:00' ? null : hhmm,
          status: r.status as string,
          priority: toPriority(r.priority),
          done,
          mine: Boolean(r.mine),
          projectId: r.projectId as string,
          projectName: names.get(r.projectId as string) ?? null,
          recordType: (r.recordType as string | null) ?? null,
        });
      }
      for (const t of tasks) {
        items.push({
          key: `task:${t.id}`,
          source: t.kind === 'reminder' ? 'reminder' : 'task',
          id: t.id as string,
          category: t.kind === 'reminder' ? 'reminders' : 'my_tasks',
          title: t.title as string,
          reference: null,
          date: t.dueDate as string,
          time: (t.dueTime as string | null) ?? null,
          status: t.status as string,
          priority: toPriority(t.priority),
          done: t.status === 'done',
          mine: true,
          received: Boolean(t.received),
          projectId: (t.projectId as string | null) ?? null,
          projectName: t.projectId ? names.get(t.projectId as string) ?? null : null,
        });
      }
      return items;
    });
    // Meetings come only from a calendar the user connected themselves;
    // RealityCapture has no meeting records of its own to invent from.
    const external = await externalP;
    const items = [...base, ...external.items]
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
    return { timezone: tz, from: q.from, to: q.to, meetingsAvailable: external.sources.length > 0, calendars: external.sources, items };
  }

  // ── Search ───────────────────────────────────────────────────────────────

  async search(companyId: string, userId: string, query: string, companyRole?: CompanyRole) {
    const q = query.trim();
    if (q.length < 2) return { query: q, results: [] };
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    // Hybrid project-access policy: search never surfaces records of projects the
    // caller cannot access (the management team sees all; applied in enforce mode).
    const visibleIds = companyRole && this.projectAccess
      ? await this.projectAccess.accessibleProjectIds(companyId, userId, companyRole)
      : null;
    return this.db.withTenant(companyId, async (sql) => {
      const subcontractor = await this.subcontractorProjects(sql, userId);
      const hidden = visibleIds
        ? (await sql`SELECT id FROM projects WHERE company_id = ${companyId} AND NOT (id = ANY(${visibleIds}::uuid[]))`).map((r) => r.id as string)
        : [];
      const sub = [...subcontractor, ...hidden];
      const rows = await sql`
        (SELECT 'project' AS type, p.id, p.id AS project_id, p.code AS reference, p.name AS title, p.status AS status, NULL AS record_type
          FROM projects p WHERE p.company_id = ${companyId} AND p.status <> 'archived' AND NOT (p.id = ANY(${sub}::uuid[])) AND (p.name ILIKE ${like} OR p.code ILIKE ${like}) LIMIT 5)
        UNION ALL
        (SELECT 'issue', i.id, i.project_id, i.issue_number, i.title, i.status::text, NULL
          FROM issues i WHERE i.company_id = ${companyId} AND NOT (i.project_id = ANY(${sub}::uuid[])) AND (i.title ILIKE ${like} OR i.issue_number ILIKE ${like})
          ORDER BY i.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'rfi', r.id, r.project_id, r.rfi_number, r.subject, r.status, NULL
          FROM rfis r WHERE r.company_id = ${companyId}
            AND (NOT (r.project_id = ANY(${sub}::uuid[])) OR r.created_by = ${userId} OR r.assigned_to = ${userId})
            AND (r.subject ILIKE ${like} OR r.rfi_number ILIKE ${like})
          ORDER BY r.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'snag', s.id, s.project_id, s.snag_number, s.title, s.status, NULL
          FROM snag_items s WHERE s.company_id = ${companyId} AND NOT (s.project_id = ANY(${sub}::uuid[])) AND (s.title ILIKE ${like} OR s.snag_number ILIKE ${like})
          ORDER BY s.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'qaqc', q.id, q.project_id, q.record_number, q.subject, q.status, q.record_type
          FROM qaqc_records q WHERE q.company_id = ${companyId} AND NOT (q.project_id = ANY(${sub}::uuid[])) AND (q.subject ILIKE ${like} OR q.record_number ILIKE ${like})
          ORDER BY q.updated_at DESC LIMIT 6)
        UNION ALL
        -- Projects Documents Hub: every category is searchable; record_type carries the category so the result is
        -- labelled and opens on its own tab (a Site Drawing reads and opens exactly as before).
        (SELECT 'drawing', d.id, d.project_id, d.drawing_number, d.drawing_title, d.current_workflow_status::text, d.document_category::text
          FROM site_drawings d WHERE d.company_id = ${companyId} AND NOT (d.project_id = ANY(${sub}::uuid[])) AND (d.drawing_title ILIKE ${like} OR d.drawing_number ILIKE ${like})
          ORDER BY d.updated_at DESC LIMIT 6)
        UNION ALL
        (SELECT 'user', u.id, NULL, u.email, u.first_name || ' ' || u.last_name, NULL, NULL
          FROM users u WHERE u.company_id = ${companyId} AND u.is_active
            AND (u.first_name || ' ' || u.last_name ILIKE ${like} OR u.email ILIKE ${like}) LIMIT 5)
        UNION ALL
        (SELECT 'task', t.id, t.project_id, NULL, t.title, t.status, NULL
          FROM user_tasks t WHERE t.company_id = ${companyId} AND t.user_id = ${userId} AND t.title ILIKE ${like}
          ORDER BY t.updated_at DESC LIMIT 5)
        UNION ALL
        (SELECT 'saved', s.item_id, s.project_id, s.item_type, s.label, NULL, s.item_type
          FROM saved_items s WHERE s.company_id = ${companyId} AND s.user_id = ${userId} AND s.label ILIKE ${like} LIMIT 5)
      `;
      const names = await this.projectNames(sql, companyId, rows.map((r) => r.projectId as string | null));
      return { query: q, results: rows.map((r) => ({ ...r, projectName: r.projectId ? names.get(r.projectId as string) ?? null : null })) };
    });
  }
}

function addDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
