import { Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService, toNotificationPriority } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { MessagingService } from '../messaging/messaging.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { ATTACHMENT_MAX_SIZE, ATTACHMENT_ALLOWED_EXTENSIONS } from '../../common/constants/attachment-limits';
import type { CreateRfiDto } from './dto/create-rfi.dto';
import type { UpdateRfiDto } from './dto/update-rfi.dto';
import type { RfiAttachmentUploadUrlDto } from './dto/rfi-attachment-upload-url.dto';
import type { AddRfiAttachmentDto } from './dto/add-rfi-attachment.dto';
import type { RequestClarificationDto } from './dto/request-clarification.dto';
import type { RespondToRfiDto } from './dto/respond-to-rfi.dto';
import type { AddRfiCommentDto } from './dto/add-rfi-comment.dto';
import type { DecideReviewDto } from './dto/decide-review.dto';
import type { UpsertRfiNoticeLetterDto } from './dto/upsert-rfi-notice-letter.dto';
import {
  RFI_DISCIPLINE_CODES,
  RFI_TERMINAL_STATUSES, RFI_OPEN_STATUSES, RFI_ANSWERED_STATUSES, RFI_DONE_STATUSES, RFI_CLARIFICATION_SOURCE_STATUSES, RFI_RESPOND_SOURCE_STATUSES, RFI_REVIEW_SOURCE_STATUSES,
  type PaginationMeta, type PaginationQuery, type ProjectOrganizationSlot, type RfiAttachmentKind, type RfiDocumentType, type RfiImpactLevel,
  type RfiSummary, type Rfi,
} from '@engineeringos/types';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { isProjectSubcontractor } from '../../common/authorization/project-subcontractor';
import { presignAttachmentUpload } from '../storage/presign-attachment-upload';

// ── Workflow state machine ────────────────────────────────────────
// Legacy 'open'/'answered' are the pre-existing names for the same lifecycle
// positions as 'submitted'/'responded'; an RFI created through the
// untouched create() method (which still always sets status='open') can
// walk through these same transitions without ever being renamed at the
// data layer; only the app-layer state machine treats them as equivalent.
// The status sets (RFI_TERMINAL_STATUSES and the *_SOURCE_STATUSES) live in
// packages/types/src/rfi.types.ts, shared with the web app.

// Carries an external token holder's real identity into the audit row an
// already-existing internal method (respond/decideReview/addComment) would
// write anyway, so an action taken through an rfi_external_access link
// attributes to that identity in metadata rather than silently looking
// like a real employee acted. Trailing, optional, undefined for every
// existing internal call site; see RfiExternalAccessService, the only
// caller that ever passes one.
interface ExternalActorAttribution {
  recipientEmail: string;
  organizationSlot: string;
}

// Row shapes of the queries below (postgres.js camelCases the columns; timestamps arrive as Date).
/** A findAll() row: the RFI plus its notice letter's state and the window count paginate() reads. */
export type RfiListRow = Rfi & { noticeLetterStatus: 'draft' | 'shared' | null; noticeLetterSharedAt: Date | null; fullCount: number };
/** rfi_attachments (migrations 027 and 028). */
export interface RfiAttachmentRow {
  id: string; rfiId: string; companyId: string; storageKey: string; filename: string; sizeBytes: number;
  uploadedBy: string; uploadedAt: Date; kind: RfiAttachmentKind; documentType: RfiDocumentType; documentTypeOther: string | null;
  revision: string | null; description: string | null; commentId: string | null;
}
/** rfi_comments (migration 028). */
export interface RfiCommentRow {
  id: string; rfiId: string; companyId: string; userId: string; organizationSlot: ProjectOrganizationSlot | null; body: string; createdAt: Date;
}
/** rfi_notice_letters (migration 035). */
export interface RfiNoticeLetterRow {
  id: string; companyId: string; projectId: string; rfiId: string; recipientUserId: string; recipientTitle: string; body: string;
  status: 'draft' | 'shared'; sharedAt: Date | null; sharedBy: string | null; createdBy: string; createdAt: Date; updatedAt: Date;
}
/** getDrawingUpdatesNotApplied() rows. */
export interface RfiDrawingUpdatePendingRow {
  id: string; rfiNumber: string | null; subject: string; drawingImpactLevel: RfiImpactLevel; createdAt: Date; drawingUpdateOwnerName: string | null;
}
type CountRow = { n: number };

@Injectable()
export class RfisService {
  private readonly logger = new Logger(RfisService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly messaging: MessagingService,
    private readonly projectAuth: ProjectAuthorizationService,
    private readonly riskSync: RiskEntitySync,
  ) {}

  // Format: {ProjectCode}-{OrgCode}-RFI-{DisciplineCode}-{0001}, matching the
  // real-world reference document this scheme was modeled on (e.g.
  // P162-CSC-RFI-STR-0186). Sequence counts per (project, discipline), same
  // approach issues.service.ts already uses; so STR and ARC RFIs on the
  // same project each get their own independent 0001, 0002, ...
  private async generateRfiNumber(companyId: string, projectId: string, discipline: string): Promise<string> {
    return this.db.withTenant(companyId, async (sql) => {
      const [proj] = await sql<{ code: string | null; orgCode: string | null }[]>`SELECT code, org_code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      const projectCode = (proj?.code ?? 'PRJ').toUpperCase();
      const orgCode = (proj?.orgCode ?? 'GEN').toUpperCase();
      const disciplineCode = RFI_DISCIPLINE_CODES[discipline as keyof typeof RFI_DISCIPLINE_CODES] ?? 'OTH';
      const [cnt] = await sql<CountRow[]>`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND discipline = ${discipline}`;
      const seq = String(Number(cnt.n) + 1).padStart(4, '0');
      return `${projectCode}-${orgCode}-RFI-${disciplineCode}-${seq}`;
    });
  }

  async create(companyId: string, projectId: string, userId: string, dto: CreateRfiDto): Promise<Rfi> {
    const rfiNumber = await this.generateRfiNumber(companyId, projectId, dto.discipline);

    // A subcontractor project member can only ever raise a 'subcontractor'
    // RFI, regardless of what raisedByOrganizationSlot the client sent;
    // this is the one place that matters, since SubcontractorRfiAccessGuard
    // only blocks the WRITE endpoints it already knows are main-contractor-
    // only; it doesn't rewrite this request's body. Everyone else gets
    // whatever they asked for, defaulting to 'main_contractor' (the
    // pre-existing, sole value every RFI had before this column existed).
    const [requesterMembership] = await this.db.withTenant(companyId, sql => sql<{ role: string }[]>`
      SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}
    `);
    const raisedByOrganizationSlot = requesterMembership?.role === 'subcontractor'
      ? 'subcontractor'
      : (dto.raisedByOrganizationSlot ?? 'main_contractor');

    // Upload-RFI quick-create path: a DC backfilling an RFI already raised
    // and answered elsewhere can set the initial status straight away
    // (rather than walking it through later) and attach the answer text at
    // creation time; answered_at/answered_by are only meaningful once an
    // answer actually exists, so both stay null for a plain 'open' create.
    const initialStatus = dto.initialStatus ?? 'open';
    const isPreAnswered = initialStatus === 'answered' || initialStatus === 'closed';

    const costImpactLevel = resolveImpactLevel(dto.costImpactLevel, dto.costImpact) ?? 'no';
    const costImpactBool = costImpactLevel === 'yes';
    const timeImpactLevel = resolveImpactLevel(dto.timeImpactLevel, dto.timeImpact) ?? 'no';
    const timeImpactBool = timeImpactLevel === 'yes';

    const [rfi] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      INSERT INTO rfis (
        company_id, project_id, rfi_number, subject, question,
        priority, discipline, discipline_other, cost_impact, time_impact,
        cost_impact_level, cost_impact_amount, cost_impact_currency, cost_impact_description,
        time_impact_level, time_impact_days, time_impact_description,
        drawing_impact_level, drawing_impact_description, drawing_update_owner_id,
        assigned_to, due_date, status, answer, answered_at, answered_by, created_by,
        raised_by_organization_slot, origin, origin_reference
      ) VALUES (
        ${companyId}, ${projectId}, ${rfiNumber}, ${dto.subject}, ${dto.question},
        ${dto.priority ?? 'medium'}, ${dto.discipline}, ${dto.disciplineOther ?? null},
        ${costImpactBool}, ${timeImpactBool},
        ${costImpactLevel}, ${dto.costImpactAmount ?? null}, ${dto.costImpactCurrency ?? null}, ${dto.costImpactDescription ?? null},
        ${timeImpactLevel}, ${dto.timeImpactDays ?? null}, ${dto.timeImpactDescription ?? null},
        ${dto.drawingImpactLevel ?? 'no'}, ${dto.drawingImpactDescription ?? null}, ${dto.drawingUpdateOwnerId ?? null},
        ${dto.assignedTo ?? null},
        ${dto.dueDate ?? null}, ${initialStatus}, ${dto.answer ?? null},
        CASE WHEN ${isPreAnswered} THEN NOW() ELSE NULL END,
        CASE WHEN ${isPreAnswered} THEN ${userId}::uuid ELSE NULL END,
        ${userId},
        ${raisedByOrganizationSlot}, ${dto.origin ?? 'platform'}, ${dto.originReference ?? null}
      )
      RETURNING *`);

    if (dto.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'rfi_assigned',
        title: `You were assigned to RFI ${rfiNumber}: ${dto.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfi.id,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(rfi.priority),
        actionRequired: true,
      });
    }

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfi.id);
    return rfi;
  }

  // viewerId + a project_members lookup for its role: when the caller is
  // themselves a 'subcontractor' project member, every result is further
  // narrowed to r.created_by = viewerId; a real, critical isolation gap
  // otherwise, since "Subcontractor's RFIs" was previously one shared
  // window showing EVERY subcontractor-raised RFI to ANY subcontractor on
  // the project, letting one subcontractor-company account read another's.
  // A non-subcontractor viewer (any org category, any company role) is
  // completely unaffected; they keep seeing everything the view/other
  // filters already select, same as before this check existed.

  async findAll(companyId: string, projectId: string, query: PaginationQuery & {
    status?: string; priority?: string; discipline?: string;
    costImpactLevel?: string; timeImpactLevel?: string; assignedTo?: string;
    dateFrom?: string; dateTo?: string; view?: 'main' | 'subcontractor'; origin?: string;
  }, viewerId?: string): Promise<PaginationMeta & { data: RfiListRow[] }> {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const isolateToViewer = await isProjectSubcontractor(this.db, companyId, projectId, viewerId);

    const rows = await this.db.withTenant(companyId, sql => sql<RfiListRow[]>`
      SELECT r.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        u_dwg.first_name || ' ' || u_dwg.last_name AS drawing_update_owner_name,
        nl.status AS notice_letter_status,
        nl.shared_at AS notice_letter_shared_at,
        COUNT(*) OVER() AS full_count
      FROM rfis r
      LEFT JOIN users u_c ON u_c.id = r.created_by
      LEFT JOIN users u_a ON u_a.id = r.assigned_to
      LEFT JOIN users u_dwg ON u_dwg.id = r.drawing_update_owner_id
      LEFT JOIN rfi_notice_letters nl ON nl.rfi_id = r.id
      WHERE r.project_id = ${projectId} AND r.company_id = ${companyId}
        AND (${query.status ?? null}::text IS NULL OR r.status = ${query.status ?? null})
        AND (${query.priority ?? null}::text IS NULL OR r.priority = ${query.priority ?? null})
        AND (${query.discipline ?? null}::text IS NULL OR r.discipline::text = ${query.discipline ?? null})
        AND (${query.costImpactLevel ?? null}::text IS NULL OR r.cost_impact_level = ${query.costImpactLevel ?? null})
        AND (${query.timeImpactLevel ?? null}::text IS NULL OR r.time_impact_level = ${query.timeImpactLevel ?? null})
        AND (${query.assignedTo ?? null}::uuid IS NULL OR r.assigned_to = ${query.assignedTo ?? null}::uuid)
        AND (${query.dateFrom ?? null}::timestamptz IS NULL OR r.created_at >= ${query.dateFrom ?? null}::timestamptz)
        AND (${query.dateTo ?? null}::timestamptz IS NULL OR r.created_at <= ${query.dateTo ?? null}::timestamptz)
        -- "Main Contractor's RFIs" is everything NOT raised by a
        -- subcontractor (client/pmc/ldc/main_contractor-raised RFIs all
        -- stay in the one main register); "Subcontractor's RFIs" is just
        -- the subcontractor-raised ones. No view param = unfiltered
        -- (existing callers, and the landing page's own summary counts).
        AND (${query.view ?? null}::text IS NULL
          OR (${query.view ?? null} = 'subcontractor' AND r.raised_by_organization_slot = 'subcontractor')
          OR (${query.view ?? null} = 'main' AND r.raised_by_organization_slot != 'subcontractor'))
        AND (${query.origin ?? null}::text IS NULL OR r.origin = ${query.origin ?? null})
        AND (${isolateToViewer} = false OR r.created_by = ${viewerId ?? null}::uuid)
      ORDER BY
        CASE r.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        r.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async findOne(companyId: string, projectId: string, rfiId: string, viewerId?: string): Promise<Rfi> {
    const [rfi] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      SELECT r.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        u_ans.first_name || ' ' || u_ans.last_name AS answered_by_name,
        u_dwg.first_name || ' ' || u_dwg.last_name AS drawing_update_owner_name,
        u_cl.first_name || ' ' || u_cl.last_name AS closed_by_name
      FROM rfis r
      LEFT JOIN users u_c ON u_c.id = r.created_by
      LEFT JOIN users u_a ON u_a.id = r.assigned_to
      LEFT JOIN users u_ans ON u_ans.id = r.answered_by
      LEFT JOIN users u_dwg ON u_dwg.id = r.drawing_update_owner_id
      LEFT JOIN users u_cl ON u_cl.id = r.closed_by
      WHERE r.id = ${rfiId} AND r.project_id = ${projectId} AND r.company_id = ${companyId}
    `);
    if (!rfi) throw new NotFoundException(`RFI ${rfiId} not found.`);
    // Direct-by-id reads bypass findAll()'s own isolation filter; re-check
    // here so a subcontractor can't reach another subcontractor's RFI by
    // guessing/pasting its id. Main-contractor-raised RFIs stay visible to
    // any subcontractor on the project (the existing, unaffected "read
    // window 1, read-only" design from the RFI split).
    if (rfi.raisedByOrganizationSlot === 'subcontractor' && rfi.createdBy !== viewerId) {
      if (await isProjectSubcontractor(this.db, companyId, projectId, viewerId)) {
        throw new NotFoundException(`RFI ${rfiId} not found.`);
      }
    }
    return rfi;
  }

  async update(companyId: string, projectId: string, rfiId: string, userId: string, dto: UpdateRfiDto): Promise<Rfi> {
    const existing = await this.findOne(companyId, projectId, rfiId);
    const isAnswering = dto.status === 'answered' && existing.status !== 'answered';

    // Neither field sent leaves both columns as they are (COALESCE).
    const costImpactLevel = resolveImpactLevel(dto.costImpactLevel, dto.costImpact);
    const costImpactBool = costImpactLevel === undefined ? undefined : costImpactLevel === 'yes';
    const timeImpactLevel = resolveImpactLevel(dto.timeImpactLevel, dto.timeImpact);
    const timeImpactBool = timeImpactLevel === undefined ? undefined : timeImpactLevel === 'yes';

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        subject                  = COALESCE(${dto.subject ?? null}, subject),
        question                 = COALESCE(${dto.question ?? null}, question),
        answer                   = COALESCE(${dto.answer ?? null}, answer),
        status                   = COALESCE(${dto.status ?? null}, status),
        priority                 = COALESCE(${dto.priority ?? null}, priority),
        discipline               = COALESCE(${dto.discipline ?? null}, discipline),
        discipline_other         = COALESCE(${dto.disciplineOther ?? null}, discipline_other),
        cost_impact               = COALESCE(${costImpactBool ?? null}, cost_impact),
        time_impact               = COALESCE(${timeImpactBool ?? null}, time_impact),
        cost_impact_level         = COALESCE(${costImpactLevel ?? null}, cost_impact_level),
        cost_impact_amount        = COALESCE(${dto.costImpactAmount ?? null}, cost_impact_amount),
        cost_impact_currency      = COALESCE(${dto.costImpactCurrency ?? null}, cost_impact_currency),
        cost_impact_description   = COALESCE(${dto.costImpactDescription ?? null}, cost_impact_description),
        time_impact_level         = COALESCE(${timeImpactLevel ?? null}, time_impact_level),
        time_impact_days          = COALESCE(${dto.timeImpactDays ?? null}, time_impact_days),
        time_impact_description   = COALESCE(${dto.timeImpactDescription ?? null}, time_impact_description),
        drawing_impact_level        = COALESCE(${dto.drawingImpactLevel ?? null}, drawing_impact_level),
        drawing_impact_description  = COALESCE(${dto.drawingImpactDescription ?? null}, drawing_impact_description),
        drawing_update_owner_id     = COALESCE(${dto.drawingUpdateOwnerId ?? null}::uuid, drawing_update_owner_id),
        assigned_to      = COALESCE(${dto.assignedTo ?? null}::uuid, assigned_to),
        due_date         = COALESCE(${dto.dueDate ?? null}::timestamptz, due_date),
        answered_at      = CASE WHEN ${isAnswering} THEN NOW() ELSE answered_at END,
        answered_by      = CASE WHEN ${isAnswering} THEN ${userId}::uuid ELSE answered_by END,
        updated_at       = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  async delete(companyId: string, projectId: string, rfiId: string): Promise<{ message: string }> {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfis WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`RFI ${rfiId} not found.`);
    await this.riskSync.remove(companyId, 'rfi', rfiId);
    return { message: 'RFI deleted.' };
  }

  async bulkDelete(companyId: string, projectId: string, rfiIds: string[]): Promise<{ deleted: number; failed: number }> {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfis WHERE id = ANY(${rfiIds}::uuid[]) AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    // Fired for every requested id, not just the ones result.count confirms
    // were actually found: removeEntityNode() is a no-op for an id that
    // never had a risk node, so there's nothing to gate on here.
    await Promise.all(rfiIds.map(id => this.riskSync.remove(companyId, 'rfi', id)));
    return { deleted: result.count, failed: rfiIds.length - result.count };
  }

  // view: same 'main'/'subcontractor' split as findAll(): omitted keeps
  // today's unfiltered, whole-project summary (every pre-existing caller).
  async getSummary(companyId: string, projectId: string, view?: 'main' | 'subcontractor', viewerId?: string): Promise<RfiSummary> {
    const isolateToViewer = await isProjectSubcontractor(this.db, companyId, projectId, viewerId);
    const [summary] = await this.db.withTenant(companyId, sql => sql<RfiSummary[]>`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = ANY(${[...RFI_OPEN_STATUSES]})) AS open,
        COUNT(*) FILTER (WHERE status = ANY(${[...RFI_ANSWERED_STATUSES]})) AS answered,
        COUNT(*) FILTER (WHERE due_date < NOW() AND status <> ALL(${[...RFI_DONE_STATUSES]})) AS overdue
      FROM rfis
      WHERE project_id = ${projectId} AND company_id = ${companyId}
        AND (${view ?? null}::text IS NULL
          OR (${view ?? null} = 'subcontractor' AND raised_by_organization_slot = 'subcontractor')
          OR (${view ?? null} = 'main' AND raised_by_organization_slot != 'subcontractor'))
        AND (${isolateToViewer} = false OR created_by = ${viewerId ?? null}::uuid)
    `);
    return summary;
  }

  // ── Reports KPI breakdown (drawing-impact rollup) ──────────────────────────
  // Sibling to getSummary() above, mirroring issues.service.ts's own
  // getKpiBreakdown()/getOpenList() pair; getSummary() itself is left
  // completely untouched (RfisPage's stat tiles already depend on its exact
  // current shape, same reasoning issues.service.ts's own comment gives for
  // not folding these into it) and is reused as-is for the new "rfis" key's
  // summary field in ReportsService.getKpis() (see §0 in the ticket: RFIs
  // join the Reports module here for the first time).
  async getKpiBreakdown(companyId: string, projectId: string): Promise<{
    byDrawingImpact: Record<string, number>;
    drawingUpdateStatus: { totalRequiringDrawingUpdate: number; applied: number; notApplied: number };
  }> {
    const rows = await this.db.withTenant(companyId, sql => sql<{ drawingImpactLevel: RfiImpactLevel; count: number; appliedCount: number }[]>`
      SELECT drawing_impact_level, COUNT(*) AS count,
        COUNT(*) FILTER (WHERE drawing_update_applied) AS applied_count
      FROM rfis
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      GROUP BY drawing_impact_level
    `);

    const byDrawingImpact: Record<string, number> = { no: 0, yes: 0, potential: 0, tbd: 0 };
    let totalRequiringDrawingUpdate = 0;
    let applied = 0;
    for (const row of rows) {
      const level: string = row.drawingImpactLevel;
      const count = Number(row.count);
      byDrawingImpact[level] = (byDrawingImpact[level] ?? 0) + count;
      if (level !== 'no') {
        totalRequiringDrawingUpdate += count;
        applied += Number(row.appliedCount);
      }
    }
    return {
      byDrawingImpact,
      drawingUpdateStatus: { totalRequiringDrawingUpdate, applied, notApplied: totalRequiringDrawingUpdate - applied },
    };
  }

  // Mirrors issues.service.ts's getOpenList(): used by the Reports
  // rollup's "one click" not-applied list, not a general-purpose endpoint,
  // hence the flat limit + no pagination. Only RFIs that actually require a
  // drawing update and haven't gotten one yet; an RFI left at 'no' impact
  // never appears here. drawing_update_owner_name falls back to
  // assigned_to's name when no owner is explicitly set, exactly the
  // fallback remindDrawingUpdate() itself uses to resolve who to notify, so
  // this list always shows the same person a "Send reminder" click would
  // actually reach. "Days since flagged" (shown by the frontend) is
  // computed off created_at; there is no dedicated "impact set at"
  // timestamp column (not asked for in the schema), so this is the same
  // judgment call as nextStampSequence()'s format choice: documented here,
  // not a hidden assumption.
  async getDrawingUpdatesNotApplied(companyId: string, projectId: string, limit = 50): Promise<RfiDrawingUpdatePendingRow[]> {
    return this.db.withTenant(companyId, sql => sql<RfiDrawingUpdatePendingRow[]>`
      SELECT
        r.id, r.rfi_number, r.subject, r.drawing_impact_level, r.created_at,
        COALESCE(u_owner.first_name || ' ' || u_owner.last_name, u_assignee.first_name || ' ' || u_assignee.last_name) AS drawing_update_owner_name
      FROM rfis r
      LEFT JOIN users u_owner    ON u_owner.id = r.drawing_update_owner_id
      LEFT JOIN users u_assignee ON u_assignee.id = r.assigned_to
      WHERE r.project_id = ${projectId} AND r.company_id = ${companyId}
        AND r.drawing_impact_level != 'no' AND r.drawing_update_applied = false
      ORDER BY r.created_at ASC
      LIMIT ${limit}
    `);
  }

  // ── Drawing-impact follow-up ─────────────────────────────────────────────
  // drawing_update_applied only means anything once drawing_impact_level !=
  // 'no'; both methods below reject a 'no'-impact RFI rather than
  // silently flipping a flag nothing reads, per the ticket ("leave it
  // false-and-ignored for 'no'-impact RFIs... the UI should simply not show
  // applied/not-applied controls at all"). Gated with
  // @RequireProjectPermission('manage_project_records') at the controller;
  // the same permission that already gates general RFI field edits
  // (@Patch(':id')), since flipping this flag is a records-update action,
  // not an RFI-workflow transition like respond/close (which stay on
  // manage_rfis). Per the ticket's own explicit invitation to diverge and
  // state why: kept manage_project_records rather than manage_rfis because
  // "applied" is a statement about the physical drawings, not about the
  // RFI's own lifecycle; someone with manage_project_records but not
  // manage_rfis (e.g. a drafter maintaining drawing registers) is exactly
  // who should be able to flip this, and RfisController.update() already
  // establishes that same permission as this app's "edit RFI fields" gate.
  async markDrawingApplied(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if (rfi.drawingImpactLevel === 'no') {
      throw new BadRequestException('This RFI has no drawing impact to mark as applied.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        drawing_update_applied    = true,
        drawing_update_applied_at = NOW(),
        drawing_update_applied_by = ${userId},
        updated_at                = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.drawing_update_applied', {
      previousValue: false,
      newValue: true,
    });

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  // Reverse of markDrawingApplied() above, for correcting a mistaken mark;
  // same permission gate, same 'no'-impact guard.
  async markDrawingNotApplied(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if (rfi.drawingImpactLevel === 'no') {
      throw new BadRequestException('This RFI has no drawing impact to mark as not applied.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        drawing_update_applied    = false,
        drawing_update_applied_at = NULL,
        drawing_update_applied_by = NULL,
        updated_at                = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.drawing_update_unapplied', {
      previousValue: true,
      newValue: false,
    });

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  // A separate milestone from applied/not-applied above: whether the
  // updated drawing/model was actually distributed to the site team, not
  // just updated. Same guard, same permission gate, same reasoning.
  async markDrawingSentToSite(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if (rfi.drawingImpactLevel === 'no') {
      throw new BadRequestException('This RFI has no drawing/model update to send to the site team.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        drawing_update_sent_to_site    = true,
        drawing_update_sent_to_site_at = NOW(),
        drawing_update_sent_to_site_by = ${userId},
        updated_at                     = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.drawing_sent_to_site', {
      previousValue: false,
      newValue: true,
    });

    return updated;
  }

  // Reverse of markDrawingSentToSite() above, for correcting a mistaken mark.
  async markDrawingNotSentToSite(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if (rfi.drawingImpactLevel === 'no') {
      throw new BadRequestException('This RFI has no drawing/model update to mark as not sent.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        drawing_update_sent_to_site    = false,
        drawing_update_sent_to_site_at = NULL,
        drawing_update_sent_to_site_by = NULL,
        updated_at                     = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.drawing_not_sent_to_site', {
      previousValue: true,
      newValue: false,
    });

    return updated;
  }

  // ── Drawing-update reminder ──────────────────────────────────────────────
  // Gated with @RequireProjectPermission('manage_rfis') at the controller;
  // different reasoning from markDrawingApplied/markDrawingNotApplied's
  // manage_project_records gate above: nudging a specific person is a
  // management action, consistent with respond/close's own manage_rfis
  // gate, not a records-update action. Both gates are defensible; this is
  // the one used here, per the ticket's invitation to state which.
  //
  // Target resolves to drawing_update_owner_id if set, else the RFI's
  // general assigned_to, else a clear rejection telling the caller to set
  // an owner first; never a silent no-op, per the ticket.
  async remindDrawingUpdate(companyId: string, projectId: string, rfiId: string, userId: string): Promise<{ message: string }> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if (rfi.drawingImpactLevel === 'no') {
      throw new BadRequestException('This RFI has no drawing impact -- there is nothing to remind about.');
    }
    if (rfi.drawingUpdateApplied) {
      throw new BadRequestException('The drawing update for this RFI has already been applied.');
    }

    const targetUserId = rfi.drawingUpdateOwnerId ?? (rfi.assignedTo);
    if (!targetUserId) {
      throw new BadRequestException('Set a drawing update owner or assignee on this RFI before sending a reminder.');
    }

    await this.notifications.create(companyId, {
      userId: targetUserId,
      type: 'rfi_drawing_update_reminder',
      title: `Reminder: drawing update needed for RFI ${rfi.rfiNumber}: ${rfi.subject}`,
      resourceType: 'rfi',
      projectId,
      resourceId: rfiId,
      createdBy: userId,
      category: 'deadline',
      priority: 'high',
      actionRequired: true,
    });

    return { message: 'Reminder sent.' };
  }

  // ── Attachments ───────────────────────────────────────────────────────────
  // Same presigned-PUT pattern, allow-list, and size cap as issues.service.ts's
  // attachment methods; RFIs have no activity/comment thread to hang these
  // off, so they're their own flat table (rfi_attachments) instead.
  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: RfiAttachmentUploadUrlDto): Promise<{ uploadUrl: string; storageKey: string }> {
    return presignAttachmentUpload(this.storage, {
      companyId, projectId, folder: 'rfi-attachments', filename: dto.filename, sizeBytes: dto.sizeBytes,
      allowedExtensions: ATTACHMENT_ALLOWED_EXTENSIONS, maxBytes: ATTACHMENT_MAX_SIZE,
    });
  }

  // Step 2: client already PUT the bytes to `storageKey` from step 1;
  // this registers it as a new rfi_attachments row. kind/documentType/etc.
  // are all optional; omitting them keeps the DB defaults ('query'/'other')
  // from migration 028, so older callers that don't know about kinds yet
  // still work unchanged.
  async addAttachment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiAttachmentDto): Promise<RfiAttachmentRow> {
    // The route's permission check covers :projectId only; findOne() confirms the RFI belongs to it.
    await this.findOne(companyId, projectId, rfiId);

    // Real post-upload size enforcement: the client-declared dto.sizeBytes
    // was only ever checked against the limit at upload-url time (see
    // getAttachmentUploadUrl() above); it is not trusted for persistence.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['rfi-attachments']);
    const actualSizeBytes = await verifyUploadedSize(this.storage, dto.storageKey, ATTACHMENT_MAX_SIZE, { noun: 'file', before: 'adding the attachment', limitFor: 'an attachment' });

    const [attachment] = await this.db.withTenant(companyId, sql => sql<RfiAttachmentRow[]>`
      INSERT INTO rfi_attachments (
        rfi_id, company_id, storage_key, filename, size_bytes, uploaded_by,
        kind, document_type, document_type_other, revision, description, comment_id
      ) VALUES (
        ${rfiId}, ${companyId}, ${dto.storageKey}, ${dto.filename}, ${actualSizeBytes}, ${userId},
        ${dto.kind ?? 'query'}, ${dto.documentType ?? 'other'}, ${dto.documentTypeOther ?? null},
        ${dto.revision ?? null}, ${dto.description ?? null}, ${dto.commentId ?? null}
      )
      RETURNING *
    `);
    return attachment;
  }

  async getAttachments(companyId: string, projectId: string, rfiId: string): Promise<(RfiAttachmentRow & { uploadedByName: string | null; attachmentReadUrl: string | undefined })[]> {
    // The RFI must belong to this project.
    await this.findOne(companyId, projectId, rfiId);
    const rows = await this.db.withTenant(companyId, sql => sql<(RfiAttachmentRow & { uploadedByName: string | null })[]>`
      SELECT ra.*, u.first_name || ' ' || u.last_name AS uploaded_by_name
      FROM rfi_attachments ra
      LEFT JOIN users u ON u.id = ra.uploaded_by
      WHERE ra.rfi_id = ${rfiId} AND ra.company_id = ${companyId}
      ORDER BY ra.uploaded_at DESC
    `);
    // Resolve storage keys to live presigned read URLs at read time;
    // never persist a URL that can expire, same convention as everywhere
    // else in this codebase.
    const urls = await this.storage.resolveUrls(rows.map(r => r.storageKey));
    return rows.map(r => ({ ...r, attachmentReadUrl: urls.get(r.storageKey) }));
  }

  async deleteAttachment(companyId: string, projectId: string, rfiId: string, attachmentId: string): Promise<{ message: string }> {
    // The RFI must belong to this project.
    await this.findOne(companyId, projectId, rfiId);
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfi_attachments
      WHERE id = ${attachmentId} AND rfi_id = ${rfiId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`Attachment ${attachmentId} not found.`);
    return { message: 'Attachment deleted.' };
  }

  // ── Workflow ──────────────────────────────────────────────────────
  // Resource-level authorization for submit(): "is the creator" can't be
  // expressed by the route-level ProjectPermissionGuard alone (a creator
  // with no grant must still be able to submit their own RFI), so this calls
  // through to ProjectAuthorizationService (the same shared check the guard
  // itself uses: super_admin, project_lead, manage_rfis grant) for the
  // "not the creator" branch. The four reviewer-only transitions below
  // (requestClarification/respond/close/reopen) are gated at the route with
  // @RequireProjectPermission('manage_rfis') instead; that guard already
  // covers this exact same bypass set, so those methods don't repeat it.
  private canManageRfiReview(companyId: string, companyRole: CompanyRole, projectId: string, userId: string): Promise<boolean> {
    return this.projectAuth.hasProjectPermission({ companyId, id: userId, companyRole }, projectId, 'manage_rfis');
  }

  // Deterministic, unique-per-RFI stamp sequence: counts how many RFIs in
  // this project already carry a stamp in the given column and adds one.
  // Format: `{rfiNumber}-Q-{seq}` / `{rfiNumber}-A-{seq}`, zero-padded to 3
  // digits (judgment call; ticket left the exact format open as long as
  // it's deterministic and unique per RFI; documented here for review).
  private async nextStampSequence(companyId: string, projectId: string, column: 'query_stamp' | 'answer_stamp'): Promise<number> {
    const [row] = await this.db.withTenant(companyId, sql => (
      column === 'query_stamp'
        ? sql<CountRow[]>`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND query_stamp IS NOT NULL`
        : sql<CountRow[]>`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND answer_stamp IS NOT NULL`
    ));
    return Number(row.n) + 1;
  }

  // Explicit, semantic audit_log write for a named lifecycle event; adds
  // to, does not replace, the generic AuditInterceptor coverage every
  // mutating RFI route already gets. user_email/user_name are left null
  // here (only user_id is known at this layer); the generic interceptor
  // entry for the same request carries the full actor identity.
  private async writeRfiAudit(
    companyId: string,
    projectId: string,
    userId: string,
    rfiId: string,
    resourceLabel: string | null,
    action: string,
    changes: Record<string, unknown> | null,
    metadata: Record<string, unknown> | null = null,
  ): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO audit_log (
        company_id, project_id, user_id, action, resource_type, resource_id,
        resource_label, changes, metadata, source
      ) VALUES (
        ${companyId}, ${projectId}, ${userId}, ${action}, 'rfi', ${rfiId},
        ${resourceLabel}, ${changes ? JSON.stringify(changes) : null},
        ${metadata ? JSON.stringify(metadata) : null}, 'api'
      )
    `);
  }

  // draft -> submitted. Not reachable through the existing create() method
  // (which always sets status='open', i.e. the legacy equivalent of
  // 'submitted' itself): this becomes reachable once a later phase adds
  // an explicit "save as draft" creation path. Implemented per the state
  // machine as specified regardless, so it's correct the moment that
  // exists.
  async submit(companyId: string, projectId: string, rfiId: string, userId: string, userRole: CompanyRole): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const isCreator = rfi.createdBy === userId;
    if (!isCreator) {
      const authorized = await this.canManageRfiReview(companyId, userRole, projectId, userId);
      if (!authorized) {
        throw new ForbiddenException(
          "Only this RFI's creator, someone holding the 'manage_rfis' permission, the project lead, or a super admin can submit it.",
        );
      }
    }

    const oldStatus = rfi.status;
    if (oldStatus !== 'draft') {
      throw new BadRequestException(`RFI cannot be submitted from status '${oldStatus}'. Only a 'draft' RFI can be submitted.`);
    }

    const seq = await this.nextStampSequence(companyId, projectId, 'query_stamp');
    const queryStamp = `${rfi.rfiNumber}-Q-${String(seq).padStart(3, '0')}`;

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET status = 'submitted', query_stamp = ${queryStamp}, updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.submitted', {
      previousValue: oldStatus,
      newValue: 'submitted',
    });

    if (updated.assignedTo && updated.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: updated.assignedTo,
        type: 'rfi_submitted',
        title: `RFI ${rfi.rfiNumber} was submitted: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(updated.priority),
        actionRequired: true,
      });
    }

    return updated;
  }

  // (submitted|open|under_review) -> awaiting_clarification. Route-gated
  // with @RequireProjectPermission('manage_rfis'): reviewer-only, no
  // creator bypass, so no additional check here.
  async requestClarification(companyId: string, projectId: string, rfiId: string, userId: string, dto: RequestClarificationDto): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (!RFI_CLARIFICATION_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'awaiting_clarification' from status '${oldStatus}'.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET status = 'awaiting_clarification', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(
      companyId, projectId, userId, rfiId, rfi.subject, 'rfi.clarification_requested',
      { previousValue: oldStatus, newValue: 'awaiting_clarification' },
      { reasonText: dto.reason },
    );

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: 'rfi_clarification_requested',
        title: `Clarification requested on RFI ${rfi.rfiNumber}: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'high',
        actionRequired: true,
      });
    }

    return updated;
  }

  // (submitted|open|under_review|awaiting_clarification) -> responded.
  // Route-gated with @RequireProjectPermission('manage_rfis'): reviewer-only
  // for the internal front door; RfiExternalAccessService calls this same
  // method for the external 'respond'-action front door, passing
  // externalActor so the audit row attributes correctly.
  async respond(companyId: string, projectId: string, rfiId: string, userId: string, dto: RespondToRfiDto, externalActor?: ExternalActorAttribution): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (!RFI_RESPOND_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'responded' from status '${oldStatus}'.`);
    }

    const seq = await this.nextStampSequence(companyId, projectId, 'answer_stamp');
    const answerStamp = `${rfi.rfiNumber}-A-${String(seq).padStart(3, '0')}`;

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        answer       = ${dto.answer},
        answered_at  = NOW(),
        answered_by  = ${userId},
        status       = 'responded',
        answer_stamp = ${answerStamp},
        updated_at   = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // Two distinct audit rows, as specced; stamp generation is its own
    // auditable event, separate from the response submission itself.
    // externalActor (present only when this was called through an
    // rfi_external_access link) is attached to the response event only,
    // not the stamp-generation one; the stamp is a system-computed
    // side effect of the response, not a second action someone "did".
    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.response_submitted', {
      previousValue: oldStatus,
      newValue: 'responded',
    }, externalActor ? { externalActor } : null);
    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.answer_stamp_generated', {
      previousValue: null,
      newValue: answerStamp,
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: 'rfi_responded',
        title: `RFI ${rfi.rfiNumber} was answered: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(updated.priority),
        actionRequired: true,
      });
    }

    return updated;
  }

  // (responded|answered) -> under_review. The "PMC or client reviews the
  // answer" stage; the status value has existed in the CHECK constraint
  // and RFI_RESPOND_SOURCE_STATUSES since migration 028, but nothing ever
  // transitioned an RFI into it until now. Route-gated with
  // @RequireProjectPermission('manage_rfis') for the internal front door;
  // the external front door (RfiExternalAccessService) calls this same
  // method under a 'review'-action token instead of duplicating the state
  // machine.
  async submitForReview(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (!RFI_REVIEW_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'under_review' from status '${oldStatus}'.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET status = 'under_review', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.review_submitted', {
      previousValue: oldStatus,
      newValue: 'under_review',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: 'rfi_review_submitted',
        title: `RFI ${rfi.rfiNumber} sent for review: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'approval',
        priority: 'normal',
        actionRequired: true,
      });
    }

    return updated;
  }

  // under_review -> closed (approved) or -> awaiting_clarification (rejected).
  // Judgment call on the reject branch: routes to 'awaiting_clarification',
  // not back to 'responded'; a review rejection is modeled as the
  // reviewer's own form of "this needs more from the engineer before I can
  // accept it," the exact same lifecycle position requestClarification()
  // already puts an RFI in, and 'awaiting_clarification' is already a legal
  // predecessor to respond() (RFI_RESPOND_SOURCE_STATUSES), so the engineer can
  // simply re-answer and the RFI can be sent for review again. Because of
  // that, `comment` is required on rejection for the same reason
  // RequestClarificationDto.reason is required; see DecideReviewDto.
  // Route-gated with @RequireProjectPermission('manage_rfis') internally;
  // the external 'review'-action front door calls this same method,
  // passing externalActor so the audit row attributes correctly.
  async decideReview(companyId: string, projectId: string, rfiId: string, userId: string, dto: DecideReviewDto, externalActor?: ExternalActorAttribution): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (oldStatus !== 'under_review') {
      throw new BadRequestException(`RFI cannot be reviewed from status '${oldStatus}'. Only an 'under_review' RFI can be approved or rejected.`);
    }

    const newStatus = dto.decision === 'approved' ? 'closed' : 'awaiting_clarification';
    const isClosing = newStatus === 'closed';
    const metadata = (dto.comment || externalActor)
      ? { ...(dto.comment ? { comment: dto.comment } : {}), ...(externalActor ? { externalActor } : {}) }
      : null;
    // DecideReviewDto is shared between the internal :id/decide-review route
    // and the public /rfis/external/:token/review route (RfiExternalAccessService.
    // reviewExternal()): dto.organizationSlot must never be trusted once
    // externalActor is present, since that would let an external caller's own
    // request body claim a different party than the link was actually issued
    // for. Same "source it from the token, not client input" rule
    // commentExternal() already applies to organizationSlot.
    const closingOrganizationSlot = externalActor ? externalActor.organizationSlot : (dto.organizationSlot ?? null);

    // Same "closed by whom, as which party" attribution as close() below;
    // an approval is the other door that can transition an RFI to 'closed',
    // so it needs the identical treatment for the summary line (§4) to hold
    // regardless of which door was used. Only written when actually
    // closing; a rejection leaves these columns untouched.
    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        status                       = ${newStatus},
        closed_at                    = CASE WHEN ${isClosing} THEN NOW() ELSE closed_at END,
        closed_by                    = CASE WHEN ${isClosing} THEN ${userId}::uuid ELSE closed_by END,
        closed_as_organization_slot  = CASE WHEN ${isClosing} THEN ${closingOrganizationSlot} ELSE closed_as_organization_slot END,
        closed_by_external_email     = CASE WHEN ${isClosing} THEN ${externalActor?.recipientEmail ?? null} ELSE closed_by_external_email END,
        updated_at                   = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(
      companyId, projectId, userId, rfiId, rfi.subject,
      dto.decision === 'approved' ? 'rfi.review_approved' : 'rfi.review_rejected',
      { previousValue: oldStatus, newValue: newStatus },
      metadata,
    );

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: dto.decision === 'approved' ? 'rfi_review_approved' : 'rfi_review_rejected',
        title: dto.decision === 'approved'
          ? `RFI ${rfi.rfiNumber} approved and closed: ${rfi.subject}`
          : `RFI ${rfi.rfiNumber} review rejected, needs clarification: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'approval',
        priority: dto.decision === 'approved' ? 'normal' : 'high',
        actionRequired: dto.decision !== 'approved',
      });
    }

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  // Any non-terminal status -> closed. Deliberate manager override: closing
  // is legal from any active status, not just responded/answered ("RFI
  // Manager: Full control, Close RFI" per spec): documented here as an
  // intentional broadening, not an oversight. Route-gated with
  // @RequireProjectPermission('manage_rfis').
  //
  // organizationSlot/externalActor: same "closed by whom, as which party"
  // attribution as decideReview()'s approve branch; closed_at/closed_by
  // have existed since migration 001 but were never written to before this.
  // externalActor has no real caller today (there is no external 'close'
  // action; only respond/review/comment_only), but the trailing-optional
  // param is added for the same reason respond()/decideReview()/addComment()
  // already carry one: consistency, and so this method doesn't need
  // reshaping if an external close front door is ever added later.
  //
  // reopen() is deliberately left untouched (out of scope): these four
  // columns are NOT cleared on reopen, so a reopened-then-reclosed RFI's
  // previous closer stays in the row (and the audit trail) until the next
  // close() call overwrites them with the new close's attribution. The
  // summary line (RfiDetailPage) only ever renders while status === 'closed',
  // so stale attribution from before a reopen is never shown while the RFI
  // is actually open again.
  async close(companyId: string, projectId: string, rfiId: string, userId: string, organizationSlot?: string, externalActor?: ExternalActorAttribution): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (RFI_TERMINAL_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI is already in a terminal status ('${oldStatus}') and cannot be closed again.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET
        status                       = 'closed',
        closed_at                    = NOW(),
        closed_by                    = ${userId},
        closed_as_organization_slot  = ${organizationSlot ?? null},
        closed_by_external_email     = ${externalActor?.recipientEmail ?? null},
        updated_at                   = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.closed', {
      previousValue: oldStatus,
      newValue: 'closed',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: 'rfi_closed',
        title: `RFI ${rfi.rfiNumber} was closed: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'normal',
      });
    }

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  // closed -> responded only. Judgment call: always reopens to 'responded'
  // rather than reading the prior status (which could have been 'answered')
  // off the most recent 'rfi.closed' audit_log row; the ticket explicitly
  // allowed either; this is the simpler, deterministic option. Route-gated
  // with @RequireProjectPermission('manage_rfis').
  async reopen(companyId: string, projectId: string, rfiId: string, userId: string): Promise<Rfi> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status;
    if (oldStatus !== 'closed') {
      throw new BadRequestException(`Only a 'closed' RFI can be reopened (current status: '${oldStatus}').`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Rfi[]>`
      UPDATE rfis SET status = 'responded', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject, 'rfi.reopened', {
      previousValue: oldStatus,
      newValue: 'responded',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy,
        type: 'rfi_reopened',
        title: `RFI ${rfi.rfiNumber} was reopened: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'high',
        actionRequired: true,
      });
    }

    await this.riskSync.recalc(companyId, projectId, 'rfi', rfiId);
    return updated;
  }

  // ── Comments ─────────────────────────────────────────────────────────────
  // externalActor: present only when called through an rfi_external_access
  // link (RfiExternalAccessService), which also builds `dto.organizationSlot`
  // from that link's own row rather than trusting any value an external
  // caller could otherwise claim; see that service's commentExternal().
  async addComment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiCommentDto, externalActor?: ExternalActorAttribution): Promise<RfiCommentRow> {
    const rfi = await this.findOne(companyId, projectId, rfiId);

    const [comment] = await this.db.withTenant(companyId, sql => sql<RfiCommentRow[]>`
      INSERT INTO rfi_comments (rfi_id, company_id, user_id, organization_slot, body)
      VALUES (${rfiId}, ${companyId}, ${userId}, ${dto.organizationSlot ?? null}, ${dto.body})
      RETURNING *
    `);

    await this.writeRfiAudit(
      companyId, projectId, userId, rfiId, rfi.subject, 'rfi.comment_added',
      { previousValue: null, newValue: dto.body },
      externalActor ? { commentId: comment.id, externalActor } : { commentId: comment.id },
    );

    // Notify created_by + assigned_to, deduped; same person (and never
    // the commenter themself) only gets notified once.
    const recipients = new Set<string>();
    if (rfi.createdBy && rfi.createdBy !== userId) recipients.add(rfi.createdBy);
    if (rfi.assignedTo && rfi.assignedTo !== userId) recipients.add(rfi.assignedTo);

    for (const recipientId of recipients) {
      await this.notifications.create(companyId, {
        userId: recipientId,
        type: 'rfi_comment_added',
        title: `New comment on RFI ${rfi.rfiNumber}: ${rfi.subject}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'normal',
      });
    }

    return comment;
  }

  async getComments(companyId: string, projectId: string, rfiId: string): Promise<(RfiCommentRow & { userName: string | null })[]> {
    // The RFI must belong to this project.
    await this.findOne(companyId, projectId, rfiId);
    return this.db.withTenant(companyId, sql => sql<(RfiCommentRow & { userName: string | null })[]>`
      SELECT c.*, u.first_name || ' ' || u.last_name AS user_name
      FROM rfi_comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.rfi_id = ${rfiId} AND c.company_id = ${companyId}
      ORDER BY c.created_at ASC
    `);
  }

  // ── Notice Letters ───────────────────────────────────────────────────────
  // "No letter yet" is a normal, expected state the frontend needs to
  // distinguish from an actual error; returns null rather than a 404,
  // unlike findOne()'s own not-found handling.
  async getNoticeLetter(companyId: string, projectId: string, rfiId: string): Promise<RfiNoticeLetterRow | null> {
    const [letter] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      SELECT * FROM rfi_notice_letters
      WHERE rfi_id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    return letter ?? null;
  }

  // Create-or-update, gated on the RFI actually carrying a cost or time
  // impact (a notice letter with neither makes no sense as a document).
  // null/undefined impact levels (a pre-Phase-1 row that never got a
  // *_impact_level value) are treated the same as the explicit 'no' default.
  // The ON CONFLICT (rfi_id) DO UPDATE deliberately only touches
  // recipient_user_id/recipient_title/body/updated_at; status/shared_at/
  // shared_by are left alone so editing an already-shared letter's text
  // doesn't silently erase its sharing record.
  async upsertNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string, dto: UpsertRfiNoticeLetterDto): Promise<RfiNoticeLetterRow> {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const costImpactLevel = rfi.costImpactLevel ?? 'no';
    const timeImpactLevel = rfi.timeImpactLevel ?? 'no';
    if (costImpactLevel === 'no' && timeImpactLevel === 'no') {
      throw new BadRequestException('Only RFIs with a cost or time impact can have a notice letter.');
    }

    const [letter] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      INSERT INTO rfi_notice_letters (
        company_id, project_id, rfi_id, recipient_user_id, recipient_title, body, created_by
      ) VALUES (
        ${companyId}, ${projectId}, ${rfiId}, ${dto.recipientUserId}, ${dto.recipientTitle}, ${dto.body}, ${userId}
      )
      ON CONFLICT (rfi_id) DO UPDATE SET
        recipient_user_id = EXCLUDED.recipient_user_id,
        recipient_title    = EXCLUDED.recipient_title,
        body                = EXCLUDED.body,
        updated_at          = NOW()
      RETURNING *
    `);
    return letter;
  }

  // Delivers the letter through the internal messaging feature; the
  // message landing in the recipient's inbox IS the audit trail proving it
  // was sent, so this is the sole "share" mechanism (no separate share log).
  // Re-sharing an already-shared letter is allowed (re-sends the message,
  // refreshes shared_at/shared_by) rather than blocked; simpler than
  // idempotency logic the spec doesn't ask for.
  async shareNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string): Promise<RfiNoticeLetterRow> {
    const letter = await this.getNoticeLetter(companyId, projectId, rfiId);
    if (!letter) throw new NotFoundException(`No notice letter exists yet for RFI ${rfiId}.`);

    const rfi = await this.findOne(companyId, projectId, rfiId);
    const subject = `Notice: RFI ${rfi.rfiNumber ?? rfi.id} — ${rfi.subject}`;

    await this.messaging.create(companyId, userId, {
      subject,
      body: letter.body,
      recipientUserIds: [letter.recipientUserId],
      projectId,
    });

    // RETURNING * here is the letter row, not the RFI.
    const [updated] = await this.db.withTenant(companyId, sql => sql<RfiNoticeLetterRow[]>`
      UPDATE rfi_notice_letters
      SET status = 'shared', shared_at = NOW(), shared_by = ${userId}
      WHERE id = ${letter.id}
      RETURNING *
    `);
    return updated;
  }

}

/**
 * The impact level a create or update asks for. The 4-state level wins; the
 * legacy boolean (still accepted from API clients) maps to 'yes' or 'no';
 * neither sent gives undefined. The boolean columns are written from the
 * result, so both shapes stay in step.
 */
export function resolveImpactLevel(
  level: RfiImpactLevel | undefined,
  legacy: boolean | undefined,
): RfiImpactLevel | undefined {
  if (level !== undefined) return level;
  if (legacy === undefined) return undefined;
  return legacy ? 'yes' : 'no';
}
