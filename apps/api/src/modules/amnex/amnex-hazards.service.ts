import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { riskBand, riskScore, type AmnexHazard, type HazardStatus } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { asJson } from '../../database/database.service';
import { AmnexCommonService, assertSecondPerson, assertStatus, need, reference, type Ctx } from './amnex-common.service';
import type { HazardDto, HazardQueryDto } from './dto/amnex.dto';

interface HazardRow extends Omit<AmnexHazard, 'reference'> { seq: number; projectId: string }

const toHazard = ({ seq, ...row }: HazardRow): AmnexHazard => ({ ...row, reference: reference('hazard', seq) });

@Injectable()
export class AmnexHazardsService {
  constructor(private readonly common: AmnexCommonService) {}

  private select(sql: TransactionSql, ctx: Ctx, where: { id?: string } & HazardQueryDto) {
    return sql<HazardRow[]>`
      SELECT h.id, h.seq, h.project_id, h.kind, h.title, h.description, h.category, h.activity, h.location_id, h.area, h.contractor_id,
             h.likelihood, h.severity, h.residual_likelihood, h.residual_severity, h.controls, h.responsible_id,
             h.review_date::text AS review_date, h.status, h.created_by, h.created_at, h.updated_at,
             c.name AS contractor_name, concat_ws(' · ', b.name, lv.name, l.name) AS location_label,
             r.first_name || ' ' || r.last_name AS responsible_name, u.first_name || ' ' || u.last_name AS created_by_name
      FROM amnex_hazards h
      LEFT JOIN project_contractors c ON c.id = h.contractor_id
      LEFT JOIN locations l ON l.id = h.location_id LEFT JOIN levels lv ON lv.id = l.level_id LEFT JOIN buildings b ON b.id = lv.building_id
      LEFT JOIN users r ON r.id = h.responsible_id LEFT JOIN users u ON u.id = h.created_by
      WHERE h.project_id = ${ctx.projectId}
        ${where.id ? sql`AND h.id = ${where.id}` : sql``}
        ${where.status ? sql`AND h.status = ${where.status}` : sql``}
        ${where.kind ? sql`AND h.kind = ${where.kind}` : sql``}
        ${where.contractorId ? sql`AND h.contractor_id = ${where.contractorId}` : sql``}
      ORDER BY h.seq DESC LIMIT 500`;
  }

  async list(ctx: Ctx, query: HazardQueryDto): Promise<AmnexHazard[]> {
    return this.common.run(ctx, async (sql) => (await this.select(sql, ctx, query)).map(toHazard));
  }

  async get(ctx: Ctx, id: string): Promise<AmnexHazard> {
    const [row] = await this.common.run(ctx, (sql) => this.select(sql, ctx, { id }));
    if (!row) throw new NotFoundException('Hazard not found.');
    return toHazard(row);
  }

  private async check(ctx: Ctx, dto: HazardDto): Promise<void> {
    const residual = [dto.residualLikelihood, dto.residualSeverity].filter((v) => v != null).length;
    if (residual === 1) throw new BadRequestException('Give both residual likelihood and residual severity.');
    if (residual === 2 && !dto.controls?.length) throw new BadRequestException('A residual rating needs at least one control.');
    if (residual === 2 && riskScore(dto.residualLikelihood!, dto.residualSeverity!) > riskScore(dto.likelihood, dto.severity)) {
      throw new BadRequestException('Residual risk cannot be higher than the initial risk.');
    }
    await this.common.checkRefs(ctx, { locationId: dto.locationId, contractorId: dto.contractorId, people: [dto.responsibleId] });
  }

  async create(ctx: Ctx, dto: HazardDto): Promise<AmnexHazard> {
    need(ctx, 'report');
    await this.check(ctx, dto);
    const created = await this.common.run(ctx, async (sql) => {
      const seq = await this.common.nextSeq(sql, 'hazard', ctx.projectId);
      const existing = await this.common.existingRequest(sql, 'hazard', ctx.projectId, dto.clientRequestId);
      if (existing) return { id: existing, isNew: false };
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO amnex_hazards (company_id, project_id, seq, client_request_id, kind, title, description, category, activity,
          location_id, area, contractor_id, likelihood, severity, residual_likelihood, residual_severity, controls, responsible_id, review_date, created_by)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, ${dto.clientRequestId ?? null}, ${dto.kind}, ${dto.title.trim()}, ${dto.description ?? ''},
          ${dto.category}, ${dto.activity ?? null}, ${dto.locationId ?? null}, ${dto.area ?? null}, ${dto.contractorId ?? null},
          ${dto.likelihood}, ${dto.severity}, ${dto.residualLikelihood ?? null}, ${dto.residualSeverity ?? null},
          ${sql.json(asJson(dto.controls ?? []))}, ${dto.responsibleId ?? null}, ${dto.reviewDate ?? null}, ${ctx.userId})
        RETURNING id`;
      await this.common.event(sql, ctx, 'hazard', row.id, 'reported', null, 'open');
      return { id: row.id, isNew: true };
    });
    const hazard = await this.get(ctx, created.id);
    if (created.isNew) {
      const band = riskBand(riskScore(dto.likelihood, dto.severity), await this.common.matrix(ctx));
      const leads = band === 'high' || band === 'critical' ? await this.common.leads(ctx.companyId, ctx.projectId) : [];
      await this.common.notify(ctx.companyId, [...leads, dto.responsibleId], ctx.userId, {
        type: 'amnex_hazard', title: `${hazard.reference}: ${band} risk reported`, body: hazard.title, resourceType: 'amnex_hazard',
        resourceId: hazard.id, projectId: ctx.projectId, createdBy: ctx.userId, priority: band === 'critical' ? 'critical' : band === 'high' ? 'high' : 'normal',
        actionRequired: true,
      });
    }
    return hazard;
  }

  async update(ctx: Ctx, id: string, dto: HazardDto): Promise<AmnexHazard> {
    await this.check(ctx, dto);
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: HazardStatus; createdBy: string | null }>(sql, ctx, 'hazard', id);
      // Whoever reported it may correct it while it is still open; anything else is the site team's job.
      if (!ctx.access.record && !(row.createdBy === ctx.userId && row.status === 'open')) {
        throw new ForbiddenException('Your role on this project does not allow this.');
      }
      assertStatus(row.status, ['open', 'submitted', 'approved'], 'edited');
      await sql`
        UPDATE amnex_hazards SET kind = ${dto.kind}, title = ${dto.title.trim()}, description = ${dto.description ?? ''}, category = ${dto.category},
          activity = ${dto.activity ?? null}, location_id = ${dto.locationId ?? null}, area = ${dto.area ?? null}, contractor_id = ${dto.contractorId ?? null},
          likelihood = ${dto.likelihood}, severity = ${dto.severity}, residual_likelihood = ${dto.residualLikelihood ?? null},
          residual_severity = ${dto.residualSeverity ?? null}, controls = ${sql.json(asJson(dto.controls ?? []))},
          responsible_id = ${dto.responsibleId ?? null}, review_date = ${dto.reviewDate ?? null}, status = 'open', updated_at = NOW()
        WHERE id = ${id}`;
      // An approval covers what was approved, so a change returns the hazard to open.
      await this.common.event(sql, ctx, 'hazard', id, 'edited', row.status, 'open');
    });
    return this.get(ctx, id);
  }

  async move(ctx: Ctx, id: string, step: 'submit' | 'approve' | 'return' | 'close' | 'reopen', note?: string): Promise<AmnexHazard> {
    need(ctx, step === 'submit' ? 'record' : 'manage');
    const rules = {
      submit: { from: ['open'], to: 'submitted' }, approve: { from: ['submitted'], to: 'approved' }, return: { from: ['submitted'], to: 'open' },
      close: { from: ['open', 'approved'], to: 'closed' }, reopen: { from: ['closed'], to: 'open' },
    } as const;
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: HazardStatus; createdBy: string | null; controls: unknown[]; residualLikelihood: number | null }>(sql, ctx, 'hazard', id);
      assertStatus(row.status, rules[step].from, step === 'return' ? 'returned' : step === 'submit' ? 'submitted' : `${step}d`);
      if (step === 'submit' && (!row.controls.length || row.residualLikelihood == null)) {
        throw new BadRequestException('Add controls and the residual risk before sending this for approval.');
      }
      if (step === 'approve') assertSecondPerson(row.createdBy, ctx);
      if ((step === 'return' || step === 'reopen') && !note?.trim()) throw new BadRequestException('Say why.');
      await sql`UPDATE amnex_hazards SET status = ${rules[step].to}, updated_at = NOW() WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'hazard', id, step, row.status, rules[step].to, note ?? null);
    });
    return this.get(ctx, id);
  }
}
