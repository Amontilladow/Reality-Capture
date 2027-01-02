import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { riskScore, type AmnexAssessment, type AmnexAssessmentRevision, type AssessmentRow, type AssessmentStatus } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { asJson } from '../../database/database.service';
import { AmnexCommonService, assertSecondPerson, assertStatus, need, reference, type Ctx } from './amnex-common.service';
import type { AssessmentDto } from './dto/amnex.dto';

interface AssessmentDbRow extends Omit<AmnexAssessment, 'reference'> { seq: number }
const toAssessment = ({ seq, ...row }: AssessmentDbRow): AmnexAssessment => ({ ...row, reference: reference(row.kind === 'risk' ? 'RA' : row.kind, seq) });

@Injectable()
export class AmnexAssessmentsService {
  constructor(private readonly common: AmnexCommonService) {}

  private select(sql: TransactionSql, ctx: Ctx, id?: string) {
    return sql<AssessmentDbRow[]>`
      SELECT a.id, a.seq, a.kind, a.title, a.activity, a.location_id, a.contractor_id, a.assessment_rows AS rows, a.revision, a.status,
             a.review_date::text AS review_date, a.return_note, a.created_by, a.approved_at, a.updated_at,
             c.name AS contractor_name, concat_ws(' · ', b.name, lv.name, l.name) AS location_label,
             u.first_name || ' ' || u.last_name AS created_by_name, ap.first_name || ' ' || ap.last_name AS approved_by_name
      FROM amnex_assessments a
      LEFT JOIN project_contractors c ON c.id = a.contractor_id
      LEFT JOIN locations l ON l.id = a.location_id LEFT JOIN levels lv ON lv.id = l.level_id LEFT JOIN buildings b ON b.id = lv.building_id
      LEFT JOIN users u ON u.id = a.created_by LEFT JOIN users ap ON ap.id = a.approved_by
      WHERE a.project_id = ${ctx.projectId} ${id ? sql`AND a.id = ${id}` : sql``}
      ORDER BY a.seq DESC LIMIT 500`;
  }

  list(ctx: Ctx): Promise<AmnexAssessment[]> {
    return this.common.run(ctx, async (sql) => (await this.select(sql, ctx)).map(toAssessment));
  }

  async get(ctx: Ctx, id: string): Promise<AmnexAssessment & { revisions: AmnexAssessmentRevision[] }> {
    const [row] = await this.common.run(ctx, (sql) => this.select(sql, ctx, id));
    if (!row) throw new NotFoundException('Assessment not found.');
    const revisions = await this.common.run(ctx, (sql) => sql<AmnexAssessmentRevision[]>`
      SELECT r.revision, r.assessment_rows AS rows, r.approved_at, u.first_name || ' ' || u.last_name AS approved_by_name
      FROM amnex_assessment_revisions r LEFT JOIN users u ON u.id = r.approved_by
      WHERE r.assessment_id = ${id} ORDER BY r.revision DESC`);
    return { ...toAssessment(row), revisions };
  }

  private async check(ctx: Ctx, dto: AssessmentDto): Promise<void> {
    dto.rows.forEach((r, i) => {
      if (riskScore(r.residualLikelihood, r.residualSeverity) > riskScore(r.likelihood, r.severity)) {
        throw new BadRequestException(`Row ${i + 1}: residual risk cannot be higher than the initial risk.`);
      }
    });
    await this.common.checkRefs(ctx, { locationId: dto.locationId, contractorId: dto.contractorId });
  }

  async create(ctx: Ctx, dto: AssessmentDto) {
    need(ctx, 'record');
    await this.check(ctx, dto);
    const id = await this.common.run(ctx, async (sql) => {
      const seq = await this.common.nextSeq(sql, 'assessment', ctx.projectId);
      const existing = await this.common.existingRequest(sql, 'assessment', ctx.projectId, dto.clientRequestId);
      if (existing) return existing;
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO amnex_assessments (company_id, project_id, seq, client_request_id, kind, title, activity, location_id, contractor_id, assessment_rows, review_date, created_by)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${seq}, ${dto.clientRequestId ?? null}, ${dto.kind}, ${dto.title.trim()}, ${dto.activity ?? null},
          ${dto.locationId ?? null}, ${dto.contractorId ?? null}, ${sql.json(asJson(dto.rows))}, ${dto.reviewDate ?? null}, ${ctx.userId})
        RETURNING id`;
      await this.common.event(sql, ctx, 'assessment', row.id, 'created', null, 'draft');
      return row.id;
    });
    return this.get(ctx, id);
  }

  async update(ctx: Ctx, id: string, dto: AssessmentDto) {
    need(ctx, 'record');
    await this.check(ctx, dto);
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: AssessmentStatus; revision: number }>(sql, ctx, 'assessment', id);
      assertStatus(row.status, ['draft', 'approved'], 'edited');
      // The approved revision stays on record; the change is the next revision, and needs its own approval.
      const revision = row.status === 'approved' ? row.revision + 1 : row.revision;
      await sql`
        UPDATE amnex_assessments SET kind = ${dto.kind}, title = ${dto.title.trim()}, activity = ${dto.activity ?? null}, location_id = ${dto.locationId ?? null},
          contractor_id = ${dto.contractorId ?? null}, assessment_rows = ${sql.json(asJson(dto.rows))}, review_date = ${dto.reviewDate ?? null},
          revision = ${revision}, status = 'draft', approved_by = NULL, approved_at = NULL, updated_at = NOW()
        WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'assessment', id, revision > row.revision ? 'revised' : 'edited', row.status, 'draft');
    });
    return this.get(ctx, id);
  }

  async submit(ctx: Ctx, id: string) {
    need(ctx, 'record');
    const title = await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: AssessmentStatus; assessmentRows: AssessmentRow[]; title: string }>(sql, ctx, 'assessment', id);
      assertStatus(row.status, ['draft'], 'submitted');
      if (!row.assessmentRows.length) throw new BadRequestException('Add at least one hazard row.');
      if (row.assessmentRows.some((r) => !r.controls.length)) throw new BadRequestException('Every hazard row needs at least one control.');
      await sql`UPDATE amnex_assessments SET status = 'submitted', submitted_by = ${ctx.userId}, return_note = NULL, updated_at = NOW() WHERE id = ${id}`;
      await this.common.event(sql, ctx, 'assessment', id, 'submitted', 'draft', 'submitted');
      return row.title;
    });
    await this.common.notify(ctx.companyId, await this.common.leads(ctx.companyId, ctx.projectId), ctx.userId, {
      type: 'amnex_assessment', title: 'Risk assessment waiting for approval', body: title, resourceType: 'amnex_assessment',
      resourceId: id, projectId: ctx.projectId, createdBy: ctx.userId, category: 'approval', actionRequired: true,
    });
    return this.get(ctx, id);
  }

  async decide(ctx: Ctx, id: string, approve: boolean, note?: string) {
    need(ctx, 'manage');
    if (!approve && !note?.trim()) throw new BadRequestException('Say why it is returned.');
    await this.common.run(ctx, async (sql) => {
      const row = await this.common.lock<{ status: AssessmentStatus; revision: number; submittedBy: string | null; assessmentRows: AssessmentRow[] }>(sql, ctx, 'assessment', id);
      assertStatus(row.status, ['submitted'], approve ? 'approved' : 'returned');
      if (approve) {
        assertSecondPerson(row.submittedBy, ctx);
        await sql`UPDATE amnex_assessments SET status = 'approved', approved_by = ${ctx.userId}, approved_at = NOW(), updated_at = NOW() WHERE id = ${id}`;
        await sql`INSERT INTO amnex_assessment_revisions (assessment_id, company_id, revision, assessment_rows, approved_by)
          VALUES (${id}, ${ctx.companyId}, ${row.revision}, ${sql.json(asJson(row.assessmentRows))}, ${ctx.userId})`;
      } else {
        await sql`UPDATE amnex_assessments SET status = 'draft', return_note = ${note!.trim()}, updated_at = NOW() WHERE id = ${id}`;
      }
      await this.common.event(sql, ctx, 'assessment', id, approve ? 'approved' : 'returned', 'submitted', approve ? 'approved' : 'draft', note ?? null);
    });
    return this.get(ctx, id);
  }
}
