import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { ActionSource, ActionStatus, AmnexAction } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { AmnexCommonService, assertSecondPerson, assertStatus, need, reference, TABLES, type Ctx } from './amnex-common.service';
import type { ActionDto, ActionQueryDto } from './dto/amnex.dto';

interface ActionDbRow extends Omit<AmnexAction, 'reference' | 'sourceReference'> { seq: number; sourceSeq: number | null; sourceKind: string | null }

function present({ seq, sourceSeq, sourceKind, ...row }: ActionDbRow): AmnexAction {
  const prefix = row.sourceType === 'assessment' ? (sourceKind === 'risk' ? 'RA' : sourceKind ?? 'RA') : row.sourceType;
  return { ...row, reference: reference('action', seq), sourceReference: sourceSeq == null ? null : reference(prefix, sourceSeq) };
}

const LINKED: Partial<Record<ActionSource, string>> = { incident: TABLES.incident, inspection: TABLES.inspection, hazard: TABLES.hazard, assessment: TABLES.assessment };

@Injectable()
export class AmnexActionsService {
  constructor(private readonly common: AmnexCommonService) {}

  private select(sql: TransactionSql, ctx: Ctx, where: { id?: string } & ActionQueryDto) {
    return sql<ActionDbRow[]>`
      SELECT a.id, a.seq, a.source_type, a.source_id, a.title, a.description, a.action_type, a.priority, a.assignee_id, a.contractor_id,
             a.due_date::text AS due_date, a.status, a.completed_by AS completed_by_id, a.closed_at, a.created_at,
             COALESCE(h.seq, i.seq, n.seq, s.seq) AS source_seq, s.kind AS source_kind,
             c.name AS contractor_name, u.first_name || ' ' || u.last_name AS assignee_name, v.first_name || ' ' || v.last_name AS verified_by_name,
             (COALESCE(a.closed_at, NOW())::date - a.created_at::date) AS age_days,
             CASE WHEN a.status <> 'closed' AND a.due_date < CURRENT_DATE THEN CURRENT_DATE - a.due_date ELSE 0 END AS overdue_days
      FROM amnex_actions a
      LEFT JOIN project_contractors c ON c.id = a.contractor_id
      LEFT JOIN users u ON u.id = a.assignee_id LEFT JOIN users v ON v.id = a.verified_by
      LEFT JOIN amnex_hazards h ON h.id = a.source_id LEFT JOIN amnex_incidents i ON i.id = a.source_id
      LEFT JOIN amnex_inspections n ON n.id = a.source_id LEFT JOIN amnex_assessments s ON s.id = a.source_id
      WHERE a.project_id = ${ctx.projectId}
        ${where.id ? sql`AND a.id = ${where.id}` : sql``}
        ${where.status ? sql`AND a.status = ${where.status}` : sql``}
        ${where.sourceId ? sql`AND a.source_id = ${where.sourceId}` : sql``}
        ${where.mine === 'true' ? sql`AND a.assignee_id = ${ctx.userId}` : sql``}
        ${where.overdue === 'true' ? sql`AND a.status <> 'closed' AND a.due_date < CURRENT_DATE` : sql``}
      ORDER BY (a.status = 'closed'), a.due_date NULLS LAST, a.seq DESC LIMIT 500`;
  }

  list(ctx: Ctx, query: ActionQueryDto): Promise<AmnexAction[]> {
    return this.common.run(ctx, async (sql) => (await this.select(sql, ctx, query)).map(present));
  }

  async get(ctx: Ctx, id: string): Promise<AmnexAction> {
    const [row] = await this.common.run(ctx, (sql) => this.select(sql, ctx, { id }));
    if (!row) throw new NotFoundException('Action not found.');
    return present(row);
  }

  private async tellAssignee(ctx: Ctx, action: AmnexAction): Promise<void> {
    await this.common.notify(ctx.companyId, [action.assigneeId], ctx.userId, {
      type: 'amnex_action', title: `${action.reference}: corrective action for you`, body: action.title, resourceType: 'amnex_action',
      resourceId: action.id, projectId: ctx.projectId, createdBy: ctx.userId, category: 'assignment',
      priority: action.priority === 'critical' ? 'critical' : action.priority === 'high' ? 'high' : 'normal', actionRequired: true,
    });
  }

  async create(ctx: Ctx, dto: ActionDto): Promise<AmnexAction> {
    need(ctx, 'record');
    await this.common.checkRefs(ctx, { contractorId: dto.contractorId, people: [dto.assigneeId] });
    const table = LINKED[dto.sourceType];
    if (table) {
      const [row] = await this.common.run(ctx, (sql) => sql`SELECT 1 FROM ${sql(table)} WHERE id = ${dto.sourceId ?? null} AND project_id = ${ctx.projectId}`);
      if (!row) throw new BadRequestException('Choose the record this action comes from.');
    }
    const created = await this.common.run(ctx, async (sql) => {
      const seq = await this.common.nextSeq(sql, 'action', ctx.projectId);
      const existing = await this.common.existingRequest(sql, 'action', ctx.projectId, dto.clientRequestId);
      if (existing) return { id: existing, isNew: false };
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO amnex_actions (company_id, project_id, seq, client_request_id, source_type, source_id, title, description, action_type,
          priority, assignee_id, contractor_id, due_date, created_by)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, ${dto.clientRequestId ?? null}, ${dto.sourceType}, ${table ? dto.sourceId! : null},
          ${dto.title.trim()}, ${dto.description ?? null}, ${dto.actionType}, ${dto.priority}, ${dto.assigneeId ?? null}, ${dto.contractorId ?? null},
          ${dto.dueDate ?? null}, ${ctx.userId})
        RETURNING id`;
      await this.common.event(sql, ctx, 'action', row.id, 'created', null, 'open');
      return { id: row.id, isNew: true };
    });
    const action = await this.get(ctx, created.id);
    if (created.isNew) await this.tellAssignee(ctx, action);
    return action;
  }

  async update(ctx: Ctx, id: string, dto: ActionDto): Promise<AmnexAction> {
    need(ctx, 'record');
    await this.common.checkRefs(ctx, { contractorId: dto.contractorId, people: [dto.assigneeId] });
    const before = await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: ActionStatus; assigneeId: string | null; dueDate: Date | null }>(sql, ctx, 'action', id);
      assertStatus(row.status, ['open', 'in_progress'], 'edited');
      // Where an action came from never changes. A new due date starts the overdue reminders afresh.
      await sql`
        UPDATE amnex_actions SET title = ${dto.title.trim()}, description = ${dto.description ?? null}, action_type = ${dto.actionType},
          priority = ${dto.priority}, assignee_id = ${dto.assigneeId ?? null}, contractor_id = ${dto.contractorId ?? null}, due_date = ${dto.dueDate ?? null},
          overdue_notified_at = CASE WHEN due_date IS DISTINCT FROM ${dto.dueDate ?? null}::date THEN NULL ELSE overdue_notified_at END,
          escalated_at = CASE WHEN due_date IS DISTINCT FROM ${dto.dueDate ?? null}::date THEN NULL ELSE escalated_at END,
          updated_at = NOW()
        WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'action', id, 'edited', row.status, row.status);
      return row.assigneeId;
    });
    const action = await this.get(ctx, id);
    if (action.assigneeId !== before) await this.tellAssignee(ctx, action);
    return action;
  }

  async move(ctx: Ctx, id: string, step: 'progress' | 'complete' | 'verify' | 'reject' | 'reopen', note?: string): Promise<AmnexAction> {
    const rules = {
      progress: { from: ['open', 'in_progress'], to: 'in_progress', verb: 'updated' },
      complete: { from: ['open', 'in_progress'], to: 'pending_verification', verb: 'completed' },
      verify: { from: ['pending_verification'], to: 'closed', verb: 'verified' },
      reject: { from: ['pending_verification'], to: 'in_progress', verb: 'rejected' },
      reopen: { from: ['closed'], to: 'open', verb: 'reopened' },
    } as const;
    const rule = rules[step];
    const who = await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: ActionStatus; assigneeId: string | null; completedBy: string | null; createdBy: string | null }>(sql, ctx, 'action', id);
      if (step === 'progress' || step === 'complete') {
        if (!ctx.access.record && row.assigneeId !== ctx.userId) throw new ForbiddenException('Only the person responsible or the site team may update this action.');
      } else {
        need(ctx, 'manage');
      }
      assertStatus(row.status, rule.from, rule.verb);
      if (step !== 'verify' && !note?.trim()) {
        const [evidence] = step === 'complete' ? await sql`SELECT 1 FROM amnex_files WHERE entity_type = 'action' AND entity_id = ${id} LIMIT 1` : [];
        if (!evidence) throw new BadRequestException(step === 'complete' ? 'Say what was done, or attach evidence.' : 'Add a note.');
      }
      if (step === 'verify') assertSecondPerson(row.completedBy, ctx);
      await sql`
        UPDATE amnex_actions SET status = ${rule.to}, updated_at = NOW()
          ${step === 'complete' ? sql`, completed_by = ${ctx.userId}, completed_at = NOW()` : sql``}
          ${step === 'verify' ? sql`, verified_by = ${ctx.userId}, closed_at = NOW()` : sql``}
          ${step === 'reopen' ? sql`, completed_by = NULL, completed_at = NULL, verified_by = NULL, closed_at = NULL, overdue_notified_at = NULL, escalated_at = NULL` : sql``}
        WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'action', id, step, row.status, rule.to, note?.trim() ?? null);
      return row;
    });
    const action = await this.get(ctx, id);
    const base = { resourceType: 'amnex_action', resourceId: id, projectId: ctx.projectId, createdBy: ctx.userId, body: action.title } as const;
    if (step === 'complete') {
      await this.common.notify(ctx.companyId, await this.common.leads(ctx.companyId, ctx.projectId), ctx.userId,
        { ...base, type: 'amnex_action', title: `${action.reference} is ready to verify`, category: 'approval', actionRequired: true });
    }
    if (step === 'reject' || step === 'reopen') {
      await this.common.notify(ctx.companyId, [who.assigneeId], ctx.userId,
        { ...base, type: 'amnex_action', title: `${action.reference} was ${rule.verb}`, category: 'assignment', actionRequired: true });
    }
    return action;
  }
}
