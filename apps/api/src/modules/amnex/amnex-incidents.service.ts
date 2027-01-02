import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  INCIDENT_TYPE_LABELS, LOST_TIME_TYPES, RECORDABLE_TYPES,
  type AmnexIncident, type IncidentInvestigation, type IncidentStatus, type IncidentType,
} from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { asJson } from '../../database/database.service';
import { AmnexCommonService, assertSecondPerson, assertStatus, need, reference, type Ctx } from './amnex-common.service';
import type { IncidentDto, IncidentQueryDto } from './dto/amnex.dto';

const EMPTY: IncidentInvestigation = { team: [], timeline: [], fiveWhys: [], rootCause: '', contributingFactors: [] };
interface IncidentDbRow extends Omit<AmnexIncident, 'reference' | 'confidentialVisible'> { seq: number }

/** Names are for the HSE team and whoever typed them in when reporting. */
export const mayReadPeople = (ctx: Ctx, reportedBy: string | null): boolean => ctx.access.confidential || reportedBy === ctx.userId;

function present(ctx: Ctx, { seq, ...row }: IncidentDbRow): AmnexIncident {
  const visible = mayReadPeople(ctx, row.reportedById);
  const investigation = { ...EMPTY, ...row.investigation };
  return {
    ...row, reference: reference('incident', seq), confidentialVisible: visible,
    persons: visible ? row.persons : [], witnesses: visible ? row.witnesses : [],
    investigation: visible || ctx.access.investigate ? investigation : EMPTY,
  };
}

export const isSerious = (type: IncidentType, severity: number, potential?: number | null): boolean =>
  Math.max(severity, potential ?? 0) >= 4 || LOST_TIME_TYPES.includes(type) || type === 'dangerous_occurrence';

@Injectable()
export class AmnexIncidentsService {
  constructor(private readonly common: AmnexCommonService) {}

  private select(sql: TransactionSql, ctx: Ctx, where: { id?: string } & IncidentQueryDto) {
    return sql<IncidentDbRow[]>`
      SELECT i.id, i.seq, i.type, i.severity, i.potential_severity, i.title, i.description, i.occurred_at, i.location_id, i.area, i.contractor_id,
             i.immediate_actions, i.lost_days, i.restricted_days, i.first_aid_given, i.authority_notified_at, i.authority_reference, i.persons, i.witnesses, i.investigation, i.status, i.reported_by AS reported_by_id, i.created_at,
             c.name AS contractor_name, concat_ws(' · ', b.name, lv.name, l.name) AS location_label,
             r.first_name || ' ' || r.last_name AS reported_by_name, a.first_name || ' ' || a.last_name AS approved_by_name,
             x.first_name || ' ' || x.last_name AS closed_by_name
      FROM amnex_incidents i
      LEFT JOIN project_contractors c ON c.id = i.contractor_id
      LEFT JOIN locations l ON l.id = i.location_id LEFT JOIN levels lv ON lv.id = l.level_id LEFT JOIN buildings b ON b.id = lv.building_id
      LEFT JOIN users r ON r.id = i.reported_by LEFT JOIN users a ON a.id = i.approved_by LEFT JOIN users x ON x.id = i.closed_by
      WHERE i.project_id = ${ctx.projectId}
        ${where.id ? sql`AND i.id = ${where.id}` : sql``}
        ${where.status ? sql`AND i.status = ${where.status}` : sql``}
        ${where.type ? sql`AND i.type = ${where.type}` : sql``}
      ORDER BY i.occurred_at DESC, i.seq DESC LIMIT 500`;
  }

  list(ctx: Ctx, query: IncidentQueryDto): Promise<AmnexIncident[]> {
    // The register shows no names; they are read one record at a time.
    return this.common.run(ctx, async (sql) => (await this.select(sql, ctx, query)).map((r) => ({ ...present(ctx, r), persons: [], witnesses: [], investigation: EMPTY })));
  }

  async get(ctx: Ctx, id: string): Promise<AmnexIncident> {
    const [row] = await this.common.run(ctx, (sql) => this.select(sql, ctx, { id }));
    if (!row) throw new NotFoundException('Incident not found.');
    return present(ctx, row);
  }

  private async check(ctx: Ctx, dto: IncidentDto): Promise<void> {
    if (new Date(dto.occurredAt).getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('The incident cannot be in the future.');
    await this.common.checkRefs(ctx, dto);
  }

  async create(ctx: Ctx, dto: IncidentDto): Promise<AmnexIncident> {
    need(ctx, 'report');
    await this.check(ctx, dto);
    const created = await this.common.run(ctx, async (sql) => {
      const seq = await this.common.nextSeq(sql, 'incident', ctx.projectId);
      const existing = await this.common.existingRequest(sql, 'incident', ctx.projectId, dto.clientRequestId);
      if (existing) return { id: existing, isNew: false };
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO amnex_incidents (company_id, project_id, seq, client_request_id, type, severity, potential_severity, title, description, occurred_at,
          location_id, area, contractor_id, immediate_actions, lost_days, restricted_days, first_aid_given, authority_notified_at, authority_reference,
          persons, witnesses, reported_by)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, ${dto.clientRequestId ?? null}, ${dto.type}, ${dto.severity}, ${dto.potentialSeverity ?? null}, ${dto.title.trim()},
          ${dto.description}, ${dto.occurredAt}, ${dto.locationId ?? null}, ${dto.area ?? null}, ${dto.contractorId ?? null},
          ${dto.immediateActions ?? null}, ${dto.type === 'lti' ? dto.lostDays ?? 0 : 0},
          ${dto.type === 'restricted_work' || dto.type === 'lti' ? dto.restrictedDays ?? 0 : 0}, ${dto.firstAidGiven ?? false},
          ${dto.authorityNotifiedAt ?? null}, ${dto.authorityReference?.trim() || null},
          ${sql.json(asJson(dto.persons ?? []))}, ${sql.json(asJson(dto.witnesses ?? []))}, ${ctx.userId})
        RETURNING id`;
      await this.common.event(sql, ctx, 'incident', row.id, 'reported', null, 'reported');
      return { id: row.id, isNew: true };
    });
    const incident = await this.get(ctx, created.id);
    if (created.isNew) {
      await this.common.notify(ctx.companyId, await this.common.leads(ctx.companyId, ctx.projectId), ctx.userId, {
        type: 'amnex_incident', title: `${incident.reference}: ${INCIDENT_TYPE_LABELS[incident.type]} reported`, body: incident.title,
        resourceType: 'amnex_incident', resourceId: incident.id, projectId: ctx.projectId, createdBy: ctx.userId,
        priority: isSerious(incident.type, incident.severity, incident.potentialSeverity) ? 'critical' : 'high', actionRequired: true,
      });
    }
    return incident;
  }

  async update(ctx: Ctx, id: string, dto: IncidentDto): Promise<AmnexIncident> {
    need(ctx, 'investigate');
    await this.check(ctx, dto);
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: IncidentStatus; type: IncidentType; persons: unknown[]; witnesses: unknown[]; investigation: object; reportedBy: string | null }>(sql, ctx, 'incident', id);
      assertStatus(row.status, ['reported', 'investigating'], 'edited');
      // Someone who cannot read the names must not overwrite them with what their screen did not show.
      const people = mayReadPeople(ctx, row.reportedBy);
      const persons = people && dto.persons ? dto.persons : row.persons;
      const witnesses = people && dto.witnesses ? dto.witnesses : row.witnesses;
      await sql`
        UPDATE amnex_incidents SET type = ${dto.type}, severity = ${dto.severity}, potential_severity = ${dto.potentialSeverity ?? null}, title = ${dto.title.trim()}, description = ${dto.description},
          occurred_at = ${dto.occurredAt}, location_id = ${dto.locationId ?? null}, area = ${dto.area ?? null}, contractor_id = ${dto.contractorId ?? null},
          immediate_actions = ${dto.immediateActions ?? null}, lost_days = ${dto.type === 'lti' ? dto.lostDays ?? 0 : 0},
          restricted_days = ${dto.type === 'restricted_work' || dto.type === 'lti' ? dto.restrictedDays ?? 0 : 0}, first_aid_given = ${dto.firstAidGiven ?? false},
          authority_notified_at = ${dto.authorityNotifiedAt ?? null}, authority_reference = ${dto.authorityReference?.trim() || null},
          persons = ${sql.json(asJson(persons))}, witnesses = ${sql.json(asJson(witnesses))},
          investigation = ${sql.json(asJson(dto.investigation ?? row.investigation))}, updated_at = NOW()
        WHERE id = ${id}`;
      const note = row.type === dto.type ? null : `Reclassified from ${INCIDENT_TYPE_LABELS[row.type]} to ${INCIDENT_TYPE_LABELS[dto.type]}`;
      await this.common.event(sql, ctx, 'incident', id, 'edited', row.status, row.status, note);
    });
    return this.get(ctx, id);
  }

  async move(ctx: Ctx, id: string, step: 'investigate' | 'submit' | 'approve' | 'return' | 'close' | 'reopen', note?: string): Promise<AmnexIncident> {
    need(ctx, step === 'investigate' || step === 'submit' ? 'investigate' : 'manage');
    const rules = {
      investigate: { from: ['reported'], to: 'investigating', verb: 'investigated' },
      submit: { from: ['investigating'], to: 'pending_approval', verb: 'submitted' },
      approve: { from: ['pending_approval'], to: 'approved', verb: 'approved' },
      return: { from: ['pending_approval'], to: 'investigating', verb: 'returned' },
      close: { from: ['approved'], to: 'closed', verb: 'closed' },
      reopen: { from: ['approved', 'closed'], to: 'investigating', verb: 'reopened' },
    } as const;
    const rule = rules[step];
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: IncidentStatus; type: IncidentType; investigation: Partial<IncidentInvestigation>; submittedBy: string | null }>(sql, ctx, 'incident', id);
      assertStatus(row.status, rule.from, rule.verb);
      if (step === 'submit') {
        if (row.type === 'accident') throw new BadRequestException('Classify the accident before sending the investigation for approval.');
        if (!row.investigation.rootCause?.trim() || !row.investigation.fiveWhys?.some((w) => w.trim())) {
          throw new BadRequestException('Record the Five Whys and the root cause first.');
        }
      }
      if (step === 'approve') assertSecondPerson(row.submittedBy, ctx);
      if ((step === 'return' || step === 'reopen') && !note?.trim()) throw new BadRequestException('Say why.');
      if (step === 'close') {
        const [{ open }] = await sql<{ open: number }[]>`
          SELECT COUNT(*) AS open FROM amnex_actions WHERE source_type = 'incident' AND source_id = ${id} AND status <> 'closed'`;
        if (Number(open) > 0) throw new BadRequestException(`${open} corrective action(s) from this incident are still open.`);
      }
      await sql`
        UPDATE amnex_incidents SET status = ${rule.to}, updated_at = NOW()
          ${step === 'submit' ? sql`, submitted_by = ${ctx.userId}` : sql``}
          ${step === 'approve' ? sql`, approved_by = ${ctx.userId}, approved_at = NOW()` : sql``}
          ${step === 'close' ? sql`, closed_by = ${ctx.userId}, closed_at = NOW()` : sql``}
          ${step === 'reopen' ? sql`, approved_by = NULL, approved_at = NULL, closed_by = NULL, closed_at = NULL` : sql``}
        WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'incident', id, step, row.status, rule.to, note ?? null);
    });
    return this.get(ctx, id);
  }

  /** Counts this incident towards the recordable or lost-time rates. */
  static classify(type: IncidentType) {
    return { recordable: RECORDABLE_TYPES.includes(type), lostTime: LOST_TIME_TYPES.includes(type) };
  }

  /** Evidence on an incident can show people: the HSE team, or whoever reported it. */
  async assertEvidence(ctx: Ctx, id: string): Promise<void> {
    const [row] = await this.common.run(ctx, (sql) => sql<{ reportedBy: string | null }[]>`
      SELECT reported_by FROM amnex_incidents WHERE id = ${id} AND project_id = ${ctx.projectId}`);
    if (!row) throw new NotFoundException('Incident not found.');
    if (!mayReadPeople(ctx, row.reportedBy)) throw new ForbiddenException('Incident evidence is restricted to the HSE team.');
  }
}
