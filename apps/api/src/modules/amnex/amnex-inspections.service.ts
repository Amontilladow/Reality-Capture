import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  FINDING_SEVERITIES, inspectionProblems, isItemShown,
  type AmnexInspection, type AmnexTemplate, type ChecklistItem, type FindingSeverity, type InspectionAnswers, type InspectionStatus,
} from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { asJson } from '../../database/database.service';
import { AmnexCommonService, assertSecondPerson, assertStatus, need, reference, type Ctx } from './amnex-common.service';
import { STANDARD_CHECKLISTS } from './standard-checklists';
import type { SaveInspectionDto, StartInspectionDto, TemplateDto } from './dto/amnex.dto';

/** Days allowed to fix a failed check when the inspector gives no date. */
const DUE_DAYS: Record<FindingSeverity, number> = { critical: 1, high: 3, medium: 7, low: 14 };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface InspectionDbRow extends Omit<AmnexInspection, 'reference'> { seq: number }
const toInspection = ({ seq, ...row }: InspectionDbRow): AmnexInspection => ({ ...row, reference: reference('inspection', seq) });

/** Keeps only answers to items on this checklist, in the shape and size expected. */
export function cleanAnswers(items: ChecklistItem[], input: Record<string, unknown>): InspectionAnswers {
  const out: InspectionAnswers = {};
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  for (const item of items) {
    const a = input[item.id];
    if (!a || typeof a !== 'object') continue;
    const raw = a as Record<string, unknown>;
    const severity = FINDING_SEVERITIES.find((s) => s === raw.severity);
    const uuid = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);
    out[item.id] = {
      value: text(raw.value, 1000),
      note: text(raw.note, 2000),
      ...(severity ? { severity } : {}),
      assigneeId: uuid(raw.assigneeId),
      contractorId: uuid(raw.contractorId),
      dueDate: typeof raw.dueDate === 'string' && DATE.test(raw.dueDate) ? raw.dueDate : null,
    };
  }
  return out;
}

function checkItems(items: ChecklistItem[]): void {
  const seen = new Map<string, ChecklistItem>();
  for (const item of items) {
    if (seen.has(item.id)) throw new BadRequestException('Two checklist items share an id.');
    if (item.type === 'choice' && !item.options?.length) throw new BadRequestException(`“${item.label}” needs its options.`);
    // A condition may only look back, so it can never depend on itself.
    if (item.showIf && seen.get(item.showIf.item)?.type !== 'pass_fail') throw new BadRequestException(`“${item.label}” can only depend on an earlier Pass / Fail item.`);
    seen.set(item.id, item);
  }
}

@Injectable()
export class AmnexInspectionsService {
  constructor(private readonly common: AmnexCommonService) {}

  // ── Checklists ──
  templates(ctx: Ctx): Promise<AmnexTemplate[]> {
    return this.common.run(ctx, (sql) => sql<AmnexTemplate[]>`
      SELECT id, family_id, name, version, status, items, updated_at FROM amnex_templates
      WHERE project_id = ${ctx.projectId} AND status <> 'archived' ORDER BY name, version DESC`);
  }

  private async template(ctx: Ctx, id: string): Promise<AmnexTemplate> {
    const [row] = await this.common.run(ctx, (sql) => sql<AmnexTemplate[]>`
      SELECT id, family_id, name, version, status, items, updated_at FROM amnex_templates WHERE id = ${id} AND project_id = ${ctx.projectId}`);
    if (!row) throw new NotFoundException('Checklist not found.');
    return row;
  }

  private insertTemplate(sql: TransactionSql, ctx: Ctx, t: { familyId: string; name: string; version: number; status: 'draft' | 'published'; items: ChecklistItem[] }) {
    return sql<{ id: string }[]>`
      INSERT INTO amnex_templates (company_id, project_id, family_id, name, version, status, items, created_by)
      VALUES (${ctx.companyId}, ${ctx.projectId}, ${t.familyId}, ${t.name}, ${t.version}, ${t.status}, ${sql.json(asJson(t.items))}, ${ctx.userId})
      RETURNING id`;
  }

  async addStandard(ctx: Ctx): Promise<AmnexTemplate[]> {
    need(ctx, 'manage');
    await this.common.run(ctx, async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`amnex:templates:${ctx.projectId}`}, 0))`;
      const have = new Set((await sql<{ name: string }[]>`SELECT name FROM amnex_templates WHERE project_id = ${ctx.projectId}`).map((r) => r.name));
      for (const t of STANDARD_CHECKLISTS.filter((s) => !have.has(s.name))) {
        await this.insertTemplate(sql, ctx, { familyId: randomUUID(), name: t.name, version: 1, status: 'published', items: t.items });
      }
    });
    return this.templates(ctx);
  }

  async createTemplate(ctx: Ctx, dto: TemplateDto): Promise<AmnexTemplate> {
    need(ctx, 'manage');
    checkItems(dto.items);
    const [row] = await this.common.run(ctx, (sql) => this.insertTemplate(sql, ctx, { familyId: randomUUID(), name: dto.name.trim(), version: 1, status: 'draft', items: dto.items }));
    return this.template(ctx, row.id);
  }

  /** Changes a draft. Changing a published checklist starts its next version as a draft. */
  async saveTemplate(ctx: Ctx, id: string, dto: TemplateDto): Promise<AmnexTemplate> {
    need(ctx, 'manage');
    checkItems(dto.items);
    const current = await this.template(ctx, id);
    const target = await this.common.run(ctx, async (sql) => {
      if (current.status === 'draft') {
        await sql`UPDATE amnex_templates SET name = ${dto.name.trim()}, items = ${sql.json(asJson(dto.items))}, updated_at = NOW() WHERE id = ${id} AND status = 'draft'`;
        return id;
      }
      assertStatus(current.status, ['published'], 'edited');
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`amnex:templates:${ctx.projectId}`}, 0))`;
      const [draft] = await sql<{ id: string }[]>`SELECT id FROM amnex_templates WHERE family_id = ${current.familyId} AND status = 'draft'`;
      if (draft) throw new BadRequestException('This checklist already has a draft. Edit or publish the draft.');
      const [{ next }] = await sql<{ next: number }[]>`SELECT MAX(version) + 1 AS next FROM amnex_templates WHERE family_id = ${current.familyId}`;
      const [row] = await this.insertTemplate(sql, ctx, { familyId: current.familyId, name: dto.name.trim(), version: Number(next), status: 'draft', items: dto.items });
      return row.id;
    });
    return this.template(ctx, target);
  }

  async publishTemplate(ctx: Ctx, id: string): Promise<AmnexTemplate> {
    need(ctx, 'manage');
    const current = await this.template(ctx, id);
    assertStatus(current.status, ['draft'], 'published');
    if (!current.items.length) throw new BadRequestException('Add at least one check first.');
    await this.common.run(ctx, async (sql) => {
      await sql`UPDATE amnex_templates SET status = 'archived', updated_at = NOW() WHERE family_id = ${current.familyId} AND status = 'published'`;
      await sql`UPDATE amnex_templates SET status = 'published', updated_at = NOW() WHERE id = ${id}`;
    });
    return this.template(ctx, id);
  }

  // ── Inspections ──
  private select(sql: TransactionSql, ctx: Ctx, id?: string) {
    return sql<InspectionDbRow[]>`
      SELECT i.id, i.seq, i.template_name, i.template_version, i.items, i.answers, i.location_id, i.area, i.contractor_id, i.status,
             i.inspector_id, i.signed_name, i.signed_at, i.review_note, i.pass_count, i.fail_count, i.created_at,
             c.name AS contractor_name, concat_ws(' · ', b.name, lv.name, l.name) AS location_label,
             u.first_name || ' ' || u.last_name AS inspector_name, rv.first_name || ' ' || rv.last_name AS reviewed_by_name
      FROM amnex_inspections i
      LEFT JOIN project_contractors c ON c.id = i.contractor_id
      LEFT JOIN locations l ON l.id = i.location_id LEFT JOIN levels lv ON lv.id = l.level_id LEFT JOIN buildings b ON b.id = lv.building_id
      LEFT JOIN users u ON u.id = i.inspector_id LEFT JOIN users rv ON rv.id = i.reviewed_by
      WHERE i.project_id = ${ctx.projectId} ${id ? sql`AND i.id = ${id}` : sql``}
      ORDER BY i.seq DESC LIMIT 500`;
  }

  list(ctx: Ctx): Promise<AmnexInspection[]> {
    return this.common.run(ctx, async (sql) => (await this.select(sql, ctx)).map(toInspection));
  }

  async get(ctx: Ctx, id: string): Promise<AmnexInspection> {
    const [row] = await this.common.run(ctx, (sql) => this.select(sql, ctx, id));
    if (!row) throw new NotFoundException('Inspection not found.');
    return toInspection(row);
  }

  async start(ctx: Ctx, dto: StartInspectionDto): Promise<AmnexInspection> {
    need(ctx, 'record');
    const template = await this.template(ctx, dto.templateId);
    if (template.status !== 'published') throw new BadRequestException('Only a published checklist can be used.');
    await this.common.checkRefs(ctx, dto);
    const id = await this.common.run(ctx, async (sql) => {
      const seq = await this.common.nextSeq(sql, 'inspection', ctx.projectId);
      const existing = await this.common.existingRequest(sql, 'inspection', ctx.projectId, dto.clientRequestId);
      if (existing) return existing;
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO amnex_inspections (company_id, project_id, seq, client_request_id, template_id, template_name, template_version, items,
          location_id, area, contractor_id, inspector_id)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, ${dto.clientRequestId ?? null}, ${template.id}, ${template.name}, ${template.version},
          ${sql.json(asJson(template.items))}, ${dto.locationId ?? null}, ${dto.area ?? null}, ${dto.contractorId ?? null}, ${ctx.userId})
        RETURNING id`;
      await this.common.event(sql, ctx, 'inspection', row.id, 'started', null, 'draft');
      return row.id;
    });
    return this.get(ctx, id);
  }

  private mayFill(ctx: Ctx, inspectorId: string | null): void {
    if (ctx.access.manage || (ctx.access.record && inspectorId === ctx.userId)) return;
    throw new ForbiddenException('Only the inspector or an HSE lead may change this inspection.');
  }

  async save(ctx: Ctx, id: string, dto: SaveInspectionDto): Promise<AmnexInspection> {
    const current = await this.get(ctx, id);
    this.mayFill(ctx, current.inspectorId);
    const answers = cleanAnswers(current.items, dto.answers);
    await this.common.checkRefs(ctx, { locationId: dto.locationId, contractorId: dto.contractorId, people: Object.values(answers).map((a) => a.assigneeId) });
    for (const a of Object.values(answers)) {
      if (a.contractorId) await this.common.checkRefs(ctx, { contractorId: a.contractorId });
    }
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: InspectionStatus }>(sql, ctx, 'inspection', id);
      assertStatus(row.status, ['draft', 'returned'], 'changed');
      await sql`UPDATE amnex_inspections SET answers = ${sql.json(asJson(answers))}, location_id = ${dto.locationId ?? null},
        area = ${dto.area ?? null}, contractor_id = ${dto.contractorId ?? null}, updated_at = NOW() WHERE id = ${id}`;
    });
    return this.get(ctx, id);
  }

  /** Signs the inspection and raises one corrective action for each failed check. */
  async submit(ctx: Ctx, id: string, signedName: string): Promise<AmnexInspection> {
    const current = await this.get(ctx, id);
    this.mayFill(ctx, current.inspectorId);
    const assigned = await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: InspectionStatus; items: ChecklistItem[]; answers: InspectionAnswers; contractorId: string | null }>(sql, ctx, 'inspection', id);
      assertStatus(row.status, ['draft', 'returned'], 'submitted');
      const problems = inspectionProblems(row.items, row.answers);
      if (problems.length) throw new BadRequestException(problems.slice(0, 5).join(' '));
      const shown = row.items.filter((i) => i.type === 'pass_fail' && isItemShown(i, row.answers));
      const failed = shown.filter((i) => row.answers[i.id]?.value === 'fail');
      const people: string[] = [];
      for (const item of failed) {
        const answer = row.answers[item.id];
        const priority = answer.severity!;
        const seq = await this.common.nextSeq(sql, 'action', ctx.projectId);
        // Submitting again after a return updates the same action; a closed one is left as it was closed.
        const [action] = await sql<{ id: string }[]>`
          INSERT INTO amnex_actions (company_id, project_id, seq, source_type, source_id, source_key, title, description, priority,
            assignee_id, contractor_id, due_date, created_by)
          VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, 'inspection', ${id}, ${item.id}, ${item.label.slice(0, 300)}, ${answer.note ?? null}, ${priority},
            ${answer.assigneeId ?? null}, ${answer.contractorId ?? row.contractorId}, COALESCE(${answer.dueDate ?? null}::date, CURRENT_DATE + ${DUE_DAYS[priority]}::int), ${ctx.userId})
          ON CONFLICT (source_type, source_id, source_key) WHERE source_key IS NOT NULL DO UPDATE SET
            title = EXCLUDED.title, description = EXCLUDED.description, priority = EXCLUDED.priority, assignee_id = EXCLUDED.assignee_id,
            contractor_id = EXCLUDED.contractor_id, due_date = EXCLUDED.due_date, updated_at = NOW()
          WHERE amnex_actions.status <> 'closed'
          RETURNING id`;
        if (action && answer.assigneeId) people.push(answer.assigneeId);
      }
      await sql`UPDATE amnex_inspections SET status = 'submitted', signed_name = ${signedName.trim()}, signed_at = NOW(),
        pass_count = ${shown.filter((i) => row.answers[i.id]?.value === 'pass').length}, fail_count = ${failed.length}, updated_at = NOW() WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'inspection', id, 'submitted', row.status, 'submitted');
      return people;
    });
    const done = await this.get(ctx, id);
    await this.common.notify(ctx.companyId, assigned, ctx.userId, {
      type: 'amnex_action', title: `${done.reference}: corrective action for you`, body: done.templateName, resourceType: 'amnex_inspection',
      resourceId: id, projectId: ctx.projectId, createdBy: ctx.userId, category: 'assignment', actionRequired: true,
    });
    await this.common.notify(ctx.companyId, await this.common.leads(ctx.companyId, ctx.projectId), ctx.userId, {
      type: 'amnex_inspection', title: `${done.reference} submitted for review`, body: `${done.templateName}: ${done.failCount} failed`,
      resourceType: 'amnex_inspection', resourceId: id, projectId: ctx.projectId, createdBy: ctx.userId, category: 'approval',
      priority: done.failCount > 0 ? 'high' : 'normal',
    });
    return done;
  }

  async review(ctx: Ctx, id: string, approve: boolean, note?: string): Promise<AmnexInspection> {
    need(ctx, 'manage');
    if (!approve && !note?.trim()) throw new BadRequestException('Say why it is returned.');
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: InspectionStatus; inspectorId: string | null }>(sql, ctx, 'inspection', id);
      assertStatus(row.status, ['submitted'], approve ? 'approved' : 'returned');
      if (approve) assertSecondPerson(row.inspectorId, ctx);
      const to = approve ? 'approved' : 'returned';
      await sql`UPDATE amnex_inspections SET status = ${to}, reviewed_by = ${ctx.userId}, reviewed_at = NOW(), review_note = ${note ?? null}, updated_at = NOW() WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'inspection', id, to, 'submitted', to, note ?? null);
    });
    return this.get(ctx, id);
  }
}
