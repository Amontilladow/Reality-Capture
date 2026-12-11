import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService, toNotificationPriority } from '../notifications/notifications.service';
import { RiskService } from '../risk/risk.service';
import type { CreateSubmittalDto } from './dto/create-submittal.dto';
import type { UpdateSubmittalDto } from './dto/update-submittal.dto';
import type { PaginationQuery } from '@engineeringos/types';

const REVIEW_OUTCOMES = new Set(['approved', 'approved_as_noted', 'revise_and_resubmit', 'rejected']);

@Injectable()
export class SubmittalsService {
  private readonly logger = new Logger(SubmittalsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    // @Optional(): SubmittalsModule registers RiskModule as a real provider,
    // so production always gets a live instance here; this stays optional
    // purely so existing test call sites constructing SubmittalsService
    // directly keep working unchanged (see rfis.service.ts's identical
    // reasoning for its own `risk` dependency).
    @Optional() private readonly risk?: RiskService,
  ) {}

  // Event-driven incremental risk recalculation (brief section 41, Phase 20);
  // fired after any write that can change a submittal's overdue/priority/
  // review-outcome state. Never allowed to fail or slow down the submittal
  // write it's attached to, exactly like the identical pattern in
  // rfis.service.ts/issues.service.ts/snagging.service.ts.
  private async triggerRiskRecalc(companyId: string, projectId: string, submittalId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.recalculateForEntity(companyId, projectId, 'submittal', submittalId);
    } catch (err) {
      this.logger.warn(`Risk recalculation failed for submittal ${submittalId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // The removal half of the same event-driven pattern (RiskService.
  // removeEntityNode()'s own comment has the full story): fired after a
  // successful delete so a deleted submittal's risk, signals and graph
  // edges don't linger forever, including through a full Risk Intelligence
  // "Refresh" -- nothing previously called this at all.
  private async triggerRiskRemoval(companyId: string, submittalId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.removeEntityNode(companyId, 'submittal', submittalId);
    } catch (err) {
      this.logger.warn(`Risk node removal failed for submittal ${submittalId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // withTenant required for the projects lookup: projects carries the tenant_isolation
  // RLS policy. A plain this.db.query() never sets app.current_company_id, so under any DB
  // role that isn't the table owner/a superuser this SELECT sees no rows and silently falls
  // back to the generic 'PRJ' prefix instead of the real project code.
  private async generateSubmittalNumber(companyId: string, projectId: string): Promise<string> {
    return this.db.withTenant(companyId, async (sql) => {
      const [proj] = await sql`SELECT code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      const prefix = (proj?.code as string ?? 'PRJ').toUpperCase();
      const [cnt] = await sql`SELECT COUNT(*) AS n FROM submittals WHERE project_id = ${projectId}`;
      const seq = String(Number(cnt.n) + 1).padStart(4, '0');
      return `${prefix}-SUB-${seq}`;
    });
  }

  async create(companyId: string, projectId: string, userId: string, dto: CreateSubmittalDto) {
    const submittalNumber = await this.generateSubmittalNumber(companyId, projectId);
    const [submittal] = await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO submittals (
        company_id, project_id, submittal_number, title, spec_section, description,
        priority, discipline, revision, assigned_to, due_date, status, created_by
      ) VALUES (
        ${companyId}, ${projectId}, ${submittalNumber}, ${dto.title}, ${dto.specSection ?? null},
        ${dto.description ?? null}, ${dto.priority ?? 'medium'}, ${dto.discipline ?? null},
        ${dto.revision ?? null}, ${dto.assignedTo ?? null}, ${dto.dueDate ?? null},
        'submitted', ${userId}
      )
      RETURNING *`);

    if (dto.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'submittal_assigned',
        title: `You were assigned to review submittal ${submittalNumber}: ${dto.title}`,
        resourceType: 'submittal',
        projectId,
        resourceId: submittal.id as string,
        createdBy: userId,
        category: 'submittal',
        priority: toNotificationPriority(submittal.priority as string | null),
        actionRequired: true,
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, submittal.id as string);
    return submittal;
  }

  // Owner's org-category RBAC sprint, subcontractor isolation: "C,V (own
  // submittals only") same pattern as RfisService/IssuesService's own
  // isViewerSubcontractor().
  private async isViewerSubcontractor(companyId: string, projectId: string, viewerId: string | undefined): Promise<boolean> {
    if (!viewerId) return false;
    const [membership] = await this.db.withTenant(companyId, sql => sql`
      SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${viewerId}
    `);
    return membership?.role === 'subcontractor';
  }

  async findAll(companyId: string, projectId: string, query: PaginationQuery & { status?: string; priority?: string }, viewerId?: string) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const isolateToViewer = await this.isViewerSubcontractor(companyId, projectId, viewerId);

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT s.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        COUNT(*) OVER() AS full_count
      FROM submittals s
      LEFT JOIN users u_c ON u_c.id = s.created_by
      LEFT JOIN users u_a ON u_a.id = s.assigned_to
      WHERE s.project_id = ${projectId} AND s.company_id = ${companyId}
        AND (${query.status ?? null}::text IS NULL OR s.status = ${query.status ?? null})
        AND (${query.priority ?? null}::text IS NULL OR s.priority = ${query.priority ?? null})
        AND (${isolateToViewer} = false OR s.created_by = ${viewerId ?? null}::uuid)
      ORDER BY
        CASE s.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        s.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async findOne(companyId: string, projectId: string, submittalId: string, viewerId?: string) {
    const [submittal] = await this.db.withTenant(companyId, sql => sql`
      SELECT s.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name
      FROM submittals s
      LEFT JOIN users u_c ON u_c.id = s.created_by
      LEFT JOIN users u_a ON u_a.id = s.assigned_to
      WHERE s.id = ${submittalId} AND s.project_id = ${projectId} AND s.company_id = ${companyId}
    `);
    if (!submittal) throw new NotFoundException(`Submittal ${submittalId} not found.`);
    if (submittal.createdBy !== viewerId && await this.isViewerSubcontractor(companyId, projectId, viewerId)) {
      throw new NotFoundException(`Submittal ${submittalId} not found.`);
    }
    return submittal;
  }

  async update(companyId: string, projectId: string, submittalId: string, userId: string, dto: UpdateSubmittalDto) {
    const existing = await this.findOne(companyId, projectId, submittalId);
    const isReviewing = Boolean(dto.status && REVIEW_OUTCOMES.has(dto.status) && existing.status !== dto.status);

    const [updated] = await this.db.withTenant(companyId, (sql) => sql`
      UPDATE submittals SET
        title           = COALESCE(${dto.title ?? null}, title),
        spec_section    = COALESCE(${dto.specSection ?? null}, spec_section),
        description     = COALESCE(${dto.description ?? null}, description),
        status          = COALESCE(${dto.status ?? null}, status),
        priority        = COALESCE(${dto.priority ?? null}, priority),
        discipline      = COALESCE(${dto.discipline ?? null}, discipline),
        revision        = COALESCE(${dto.revision ?? null}, revision),
        assigned_to     = COALESCE(${dto.assignedTo ?? null}::uuid, assigned_to),
        due_date        = COALESCE(${dto.dueDate ?? null}::timestamptz, due_date),
        review_comments = COALESCE(${dto.reviewComments ?? null}, review_comments),
        reviewed_at     = CASE WHEN ${isReviewing} THEN NOW() ELSE reviewed_at END,
        reviewed_by     = CASE WHEN ${isReviewing} THEN ${userId}::uuid ELSE reviewed_by END,
        updated_at      = NOW()
      WHERE id = ${submittalId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    await this.triggerRiskRecalc(companyId, projectId, submittalId);
    return updated;
  }

  // withTenant required: submittals carries the tenant_isolation RLS policy
  // (migration 053) and FORCES it, so a plain this.db.query() DELETE sets no
  // app.current_company_id and silently matches 0 rows -- reporting success
  // while the row stays in the DB forever.
  async delete(companyId: string, projectId: string, submittalId: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM submittals WHERE id = ${submittalId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`Submittal ${submittalId} not found.`);
    await this.triggerRiskRemoval(companyId, submittalId);
    return { message: 'Submittal deleted.' };
  }

  async bulkDelete(companyId: string, projectId: string, submittalIds: string[]) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM submittals WHERE id = ANY(${submittalIds}::uuid[]) AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    await Promise.all(submittalIds.map(id => this.triggerRiskRemoval(companyId, id)));
    return { deleted: result.count, failed: submittalIds.length - result.count };
  }

  async getSummary(companyId: string, projectId: string, viewerId?: string) {
    const isolateToViewer = await this.isViewerSubcontractor(companyId, projectId, viewerId);
    const [summary] = await this.db.withTenant(companyId, sql => sql`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status IN ('submitted', 'under_review')) AS pending,
        COUNT(*) FILTER (WHERE status IN ('approved', 'approved_as_noted')) AS approved,
        COUNT(*) FILTER (WHERE due_date < NOW() AND status IN ('submitted','under_review')) AS overdue
      FROM submittals
      WHERE project_id = ${projectId} AND company_id = ${companyId}
        AND (${isolateToViewer} = false OR created_by = ${viewerId ?? null}::uuid)
    `);
    return summary;
  }
}
