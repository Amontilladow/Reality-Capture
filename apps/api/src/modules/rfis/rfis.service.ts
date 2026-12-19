import { Injectable, Logger, Optional, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import sharp from 'sharp';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService, toNotificationPriority } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { MessagingService } from '../messaging/messaging.service';
import { RiskService } from '../risk/risk.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { renderRfiPdf } from './rfi-pdf.template';
import { renderNoticeLetterPdf } from './rfi-notice-letter-pdf.template';
import { mergeAttachmentPdfs, type MergeableAttachment } from '../../common/pdf/attachment-pdf-merge.util';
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
import { numericCounts } from '../../common/numeric-counts';
import {
  RFI_DISCIPLINE_LABELS, RFI_DISCIPLINE_CODES, RFI_DOCUMENT_TYPE_LABELS,
  PROJECT_ORGANIZATION_SLOT_LABELS, PROJECT_ORGANIZATION_SLOTS,
  type PaginationQuery, type RfiDiscipline, type RfiImpactLevel, type RfiDocumentType,
} from '@engineeringos/types';

// ── Workflow state machine (Phase 1) ────────────────────────────────────────
// Legacy 'open'/'answered' are the pre-existing names for the same lifecycle
// positions as 'submitted'/'responded'; an RFI created through the
// untouched create() method (which still always sets status='open') can
// walk through these same transitions without ever being renamed at the
// data layer; only the app-layer state machine treats them as equivalent.
const RFI_TERMINAL_STATUSES = new Set(['closed', 'rejected', 'cancelled', 'void']);

// Statuses a request-clarification / respond call may legally start from.
const CLARIFICATION_SOURCE_STATUSES = new Set(['submitted', 'open', 'under_review']);
const RESPOND_SOURCE_STATUSES = new Set(['submitted', 'open', 'under_review', 'awaiting_clarification']);

// (responded|answered) -> under_review. 'answered' is the legacy name for
// the same lifecycle position as 'responded' (see the file header comment).
const REVIEW_SOURCE_STATUSES = new Set(['responded', 'answered']);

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

@Injectable()
export class RfisService {
  private readonly logger = new Logger(RfisService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly messaging: MessagingService,
    private readonly projectAuth: ProjectAuthorizationService,
    // @Optional(): RfisModule registers RiskModule as a real provider, so
    // production always gets a live instance here; this stays optional
    // purely so the many existing rfis.service.spec.ts call sites that
    // construct RfisService directly with the pre-existing 4-arg list keep
    // working unchanged (they get undefined here, and triggerRiskRecalc()
    // below is a no-op whenever that's the case).
    @Optional() private readonly risk?: RiskService,
  ) {}

  // Event-driven incremental risk recalculation (brief section 41): fired
  // after any write that can change an RFI's overdue/priority/impact/
  // drawing-impact/open-vs-closed state, i.e. every real risk signal input.
  // Never allowed to fail or slow down the RFI write it's attached to: a
  // recalculation error is logged and swallowed, exactly like this
  // codebase's existing AI-call degradation pattern (see
  // RiskService.generateAiBriefing), never a 500 on the caller's RFI action.
  private async triggerRiskRecalc(companyId: string, projectId: string, rfiId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.recalculateForEntity(companyId, projectId, 'rfi', rfiId);
    } catch (err) {
      this.logger.warn(`Risk recalculation failed for RFI ${rfiId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // The removal half of the same event-driven pattern: fired after a
  // successful delete so a deleted RFI's risk (if any), its signals and
  // its graph edges don't survive it -- nothing previously called this at
  // all, so they used to linger forever, including through a full
  // Risk Intelligence "Refresh".
  private async triggerRiskRemoval(companyId: string, rfiId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.removeEntityNode(companyId, 'rfi', rfiId);
    } catch (err) {
      this.logger.warn(`Risk node removal failed for RFI ${rfiId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // withTenant required for the projects lookup: projects carries the tenant_isolation
  // RLS policy. A plain this.db.query() never sets app.current_company_id, so under any DB
  // role that isn't the table owner/a superuser this SELECT sees no rows and silently falls
  // back to the generic 'PRJ' prefix instead of the real project code.
  //
  // Format: {ProjectCode}-{OrgCode}-RFI-{DisciplineCode}-{0001}, matching the
  // real-world reference document this scheme was modeled on (e.g.
  // P162-CSC-RFI-STR-0186). Sequence counts per (project, discipline), same
  // approach issues.service.ts already uses; so STR and ARC RFIs on the
  // same project each get their own independent 0001, 0002, ...
  private async generateRfiNumber(companyId: string, projectId: string, discipline: string): Promise<string> {
    return this.db.withTenant(companyId, async (sql) => {
      const [proj] = await sql`SELECT code, org_code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      const projectCode = (proj?.code as string ?? 'PRJ').toUpperCase();
      const orgCode = (proj?.orgCode as string ?? 'GEN').toUpperCase();
      const disciplineCode = RFI_DISCIPLINE_CODES[discipline as keyof typeof RFI_DISCIPLINE_CODES] ?? 'OTH';
      const [cnt] = await sql`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND discipline = ${discipline}`;
      const seq = String(Number(cnt.n) + 1).padStart(4, '0');
      return `${projectCode}-${orgCode}-RFI-${disciplineCode}-${seq}`;
    });
  }

  async create(companyId: string, projectId: string, userId: string, dto: CreateRfiDto) {
    const rfiNumber = await this.generateRfiNumber(companyId, projectId, dto.discipline);

    // A subcontractor project member can only ever raise a 'subcontractor'
    // RFI, regardless of what raisedByOrganizationSlot the client sent;
    // this is the one place that matters, since SubcontractorRfiAccessGuard
    // only blocks the WRITE endpoints it already knows are main-contractor-
    // only; it doesn't rewrite this request's body. Everyone else gets
    // whatever they asked for, defaulting to 'main_contractor' (the
    // pre-existing, sole value every RFI had before this column existed).
    const [requesterMembership] = await this.db.withTenant(companyId, sql => sql`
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

    // 4-state level fields take precedence when provided; otherwise derive
    // the level from the legacy boolean; otherwise default as before this
    // ticket ('no'/false). Both old and new columns are always written in
    // sync; nothing outside this module reads the booleans yet, but the
    // booleans stay authoritative for the current (unmodified) frontend.
    const costImpactLevel: RfiImpactLevel = dto.costImpactLevel ?? (dto.costImpact ? 'yes' : 'no');
    const costImpactBool = dto.costImpactLevel ? dto.costImpactLevel === 'yes' : (dto.costImpact ?? false);
    const timeImpactLevel: RfiImpactLevel = dto.timeImpactLevel ?? (dto.timeImpact ? 'yes' : 'no');
    const timeImpactBool = dto.timeImpactLevel ? dto.timeImpactLevel === 'yes' : (dto.timeImpact ?? false);

    // withTenant required: rfis carries the tenant_isolation RLS policy, same as
    // every other table (migration 053 added it here; rfis/submittals/transmittals/
    // qa_inspections/snag_items/snag_activities had no RLS policy at all before that,
    // despite every other table's own child tables getting one). A plain this.db.query()
    // would silently reject this insert under any non-owner/non-superuser DB role.
    const [rfi] = await this.db.withTenant(companyId, sql => sql`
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
        resourceId: rfi.id as string,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(rfi.priority as string | null),
        actionRequired: true,
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, rfi.id as string);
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
  private async isViewerSubcontractor(companyId: string, projectId: string, viewerId: string | undefined): Promise<boolean> {
    if (!viewerId) return false;
    const [membership] = await this.db.withTenant(companyId, sql => sql`
      SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${viewerId}
    `);
    return membership?.role === 'subcontractor';
  }

  async findAll(companyId: string, projectId: string, query: PaginationQuery & {
    status?: string; priority?: string; discipline?: string;
    costImpactLevel?: string; timeImpactLevel?: string; assignedTo?: string;
    dateFrom?: string; dateTo?: string; view?: 'main' | 'subcontractor'; origin?: string;
  }, viewerId?: string) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const isolateToViewer = await this.isViewerSubcontractor(companyId, projectId, viewerId);

    const rows = await this.db.withTenant(companyId, sql => sql`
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

  async findOne(companyId: string, projectId: string, rfiId: string, viewerId?: string) {
    const [rfi] = await this.db.withTenant(companyId, sql => sql`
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
      if (await this.isViewerSubcontractor(companyId, projectId, viewerId)) {
        throw new NotFoundException(`RFI ${rfiId} not found.`);
      }
    }
    return rfi;
  }

  // Everything the PDF template needs, joined in one place; the RFI (with
  // the names already joined above) plus the project's stakeholder fields,
  // which the PDF pulls in automatically rather than asking for them again.
  //
  // Phase 5 additions: the 5 named-organization rows and the query/response
  // attachment lists. RfisModule doesn't import ProjectsModule (and doesn't
  // export/need ProjectsService for anything else), so rather than wiring up
  // that whole module import for one read-only SELECT, this queries
  // project_organizations directly; the exact same query
  // ProjectsService.getOrganizations() runs, minus the resolveUrls() call
  // (the PDF needs raw buffers via storage.download(), not presigned URLs;
  // see generatePdf() below). Documented here as the judgment call the
  // ticket asked for.
  async getPdfData(companyId: string, projectId: string, rfiId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    // Stakeholder free-text columns (client_name/lead_designer/etc.) and
    // location dropped from this SELECT; the PDF/XLS no longer render a
    // Stakeholders or standalone Project section (neither exists on the
    // live RfiDetailPage; see rfi-pdf.template.ts / rfi-xls.ts), so nothing
    // downstream of this query reads them anymore.
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT name, code, org_code, logo_storage_key, stamp_storage_key
      FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    const organizations = await this.db.withTenant(companyId, sql => sql`
      SELECT slot, name, logo_storage_key
      FROM project_organizations
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      ORDER BY slot
    `);
    // Filename + document type + storage_key: no presigned read URL
    // needed (these aren't clickable links in a static generated document,
    // see rfi-xls.ts), but storage_key is needed here so generatePdf() can
    // download+embed image-type attachments directly as PDF thumbnails (see
    // rfi-pdf.template.ts's attachmentsBlock()). id is needed so
    // getExportAssets() can key its returned thumbnails to the exact
    // attachment the browser already has (RfiAttachment.id): filename
    // alone isn't a safe key, two attachments can share a name.
    const attachmentRows = await this.db.withTenant(companyId, sql => sql`
      SELECT id, filename, kind, document_type, document_type_other, storage_key
      FROM rfi_attachments
      WHERE rfi_id = ${rfiId} AND company_id = ${companyId}
      ORDER BY uploaded_at ASC
    `);
    // Comments and audit trail: shown live on RfiDetailPage's
    // Communication/Clarifications and Audit Trail sections, but never made
    // it into either export. Same data, same read pattern as
    // getComments()/the audit endpoint, just inlined here for the export.
    const commentRows = await this.db.withTenant(companyId, sql => sql`
      SELECT c.body, c.organization_slot, c.created_at, u.first_name || ' ' || u.last_name AS user_name
      FROM rfi_comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.rfi_id = ${rfiId} AND c.company_id = ${companyId}
      ORDER BY c.created_at ASC
    `);
    // writeRfiAudit() (the workflow state machine below) only ever sets
    // user_id, not the denormalized user_name/user_email columns the
    // generic AuditInterceptor fills in for other routes; resolve the
    // name via users here rather than showing blank for every RFI-specific
    // event, which would otherwise be most of this list.
    const auditRows = await this.db.withTenant(companyId, sql => sql`
      SELECT a.action, COALESCE(a.user_name, u.first_name || ' ' || u.last_name) AS user_name, a.occurred_at
      FROM audit_log a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE a.resource_type = 'rfi' AND a.resource_id = ${rfiId} AND a.company_id = ${companyId}
      ORDER BY a.occurred_at ASC
    `);
    return { rfi, project, organizations, attachmentRows, commentRows, auditRows };
  }

  async generatePdf(companyId: string, projectId: string, rfiId: string): Promise<{ buffer: Buffer; filename: string }> {
    const { rfi, project, organizations, attachmentRows, commentRows, auditRows } = await this.getPdfData(companyId, projectId, rfiId);
    const discipline = rfi.discipline as RfiDiscipline | undefined;
    const filename = `${(rfi.rfiNumber as string) ?? rfiId}.pdf`;

    // Downloaded straight to a Buffer rather than a presigned URL; the
    // template embeds it directly (see rfi-pdf.template.ts), no URL-expiry
    // race since this all happens synchronously server-side. Both optional:
    // a project with no logo/stamp set yet still renders a clean PDF.
    const [logoBuffer, stampBuffer] = await Promise.all([
      project?.logoStorageKey ? this.storage.download(project.logoStorageKey as string).catch(() => undefined) : undefined,
      project?.stampStorageKey ? this.storage.download(project.stampStorageKey as string).catch(() => undefined) : undefined,
    ]);

    // Always all 5 slots, matching RfiDetailPage's own OrganizationSlotRow
    // exactly; an unconfigured slot still shows up there (as a "No logo"
    // placeholder), so silently dropping it here would make the export show
    // less than what the live page shows, not just render it differently.
    const orgsBySlot = new Map((organizations as Array<Record<string, unknown>>).map(o => [o.slot as string, o]));
    const orgLogos = await Promise.all(
      PROJECT_ORGANIZATION_SLOTS.map(async (slot) => {
        const org = orgsBySlot.get(slot);
        const key = org?.logoStorageKey as string | undefined;
        const buffer = key ? await this.storage.download(key).catch(() => undefined) : undefined;
        return {
          slot,
          label: (org?.name as string | undefined) || PROJECT_ORGANIZATION_SLOT_LABELS[slot],
          buffer,
        };
      }),
    );

    // Image-type attachments (png/jpg/jpeg/gif/webp) get downloaded +
    // resized to an embeddable thumbnail in parallel with everything else
    // (same Promise.all-per-row convention as the org-logo fetch above);
    // non-image attachments and any image whose download/resize fails just
    // get imageBuffer: undefined, which rfi-pdf.template.ts's
    // attachmentsBlock() falls back to the plain text line for.
    const attachmentRowsTyped = attachmentRows as Array<Record<string, unknown>>;
    const withImageBuffer = async (a: Record<string, unknown>) => {
      const filename = a.filename as string;
      const storageKey = a.storageKey as string | undefined;
      const imageBuffer = storageKey && this.isImageFilename(filename)
        ? await this.storage.download(storageKey).then((raw) => this.resizeAttachmentImage(raw)).catch(() => undefined)
        : undefined;
      return {
        filename,
        documentType: a.documentType as RfiDocumentType | undefined,
        documentTypeOther: a.documentTypeOther as string | undefined,
        imageBuffer,
      };
    };
    const [queryAttachments, responseAttachments] = await Promise.all([
      Promise.all(attachmentRowsTyped.filter((a) => (a.kind ?? 'query') === 'query').map(withImageBuffer)),
      Promise.all(attachmentRowsTyped.filter((a) => a.kind === 'response').map(withImageBuffer)),
    ]);

    const comments = (commentRows as Array<Record<string, unknown>>).map((c) => ({
      userName: c.userName as string | undefined,
      organizationSlot: c.organizationSlot as string | undefined,
      body: c.body as string,
      createdAt: new Date(c.createdAt as string).toLocaleString('en-GB'),
    }));
    const auditEvents = (auditRows as Array<Record<string, unknown>>).map((a) => ({
      action: a.action as string,
      userName: a.userName as string | undefined,
      occurredAt: new Date(a.occurredAt as string).toLocaleString('en-GB'),
    }));

    const summaryBuffer = await renderRfiPdf({
      logoBuffer,
      stampBuffer,
      organizations: orgLogos,
      comments,
      auditEvents,
      assignedToName: rfi.assignedToName as string | undefined,
      dueDate: rfi.dueDate ? new Date(rfi.dueDate as string).toLocaleDateString('en-GB') : undefined,
      costImpactLevel: (rfi.costImpactLevel as string | undefined) ?? (rfi.costImpact ? 'yes' : 'no'),
      costImpactAmount: rfi.costImpactAmount != null ? Number(rfi.costImpactAmount) : undefined,
      costImpactCurrency: rfi.costImpactCurrency as string | undefined,
      costImpactDescription: rfi.costImpactDescription as string | undefined,
      timeImpactLevel: (rfi.timeImpactLevel as string | undefined) ?? (rfi.timeImpact ? 'yes' : 'no'),
      timeImpactDays: rfi.timeImpactDays != null ? Number(rfi.timeImpactDays) : undefined,
      timeImpactDescription: rfi.timeImpactDescription as string | undefined,
      // Only rendered by the template if set; an unsubmitted/legacy RFI
      // has no query_stamp/answer_stamp yet. "Uploaded By"/"date-time" mirror
      // exactly what RfiDetailPage's own StampPanel already shows on screen
      // for these two stamps (createdByName/updatedAt for the query stamp;
      // there's no dedicated "submitted at" column, and submit() is the only
      // thing that touches updated_at at that point; answeredByName/answeredAt
      // for the answer stamp) so the PDF and the live page never disagree.
      queryStamp: rfi.queryStamp
        ? { uploadedBy: rfi.createdByName as string | undefined, dateTime: new Date(rfi.updatedAt as string).toLocaleString('en-GB'), stamp: rfi.queryStamp as string }
        : undefined,
      answerStamp: rfi.answerStamp
        ? { uploadedBy: rfi.answeredByName as string | undefined, dateTime: rfi.answeredAt ? new Date(rfi.answeredAt as string).toLocaleString('en-GB') : undefined, stamp: rfi.answerStamp as string }
        : undefined,
      queryAttachments,
      responseAttachments,
      rfiNumber: (rfi.rfiNumber as string) ?? rfi.id as string,
      status: rfi.status as string,
      priority: rfi.priority as string,
      subject: rfi.subject as string,
      question: rfi.question as string,
      answer: rfi.answer as string | undefined,
      disciplineLabel: discipline ? RFI_DISCIPLINE_LABELS[discipline] : '—',
      disciplineOther: rfi.disciplineOther as string | undefined,
      projectName: (project?.name as string) ?? '—',
      projectCode: project?.code as string | undefined,
      createdByName: rfi.createdByName as string | undefined,
      createdAt: new Date(rfi.createdAt as string).toLocaleDateString('en-GB'),
      answeredByName: rfi.answeredByName as string | undefined,
      answeredAt: rfi.answeredAt ? new Date(rfi.answeredAt as string).toLocaleDateString('en-GB') : undefined,
    });

    // Appends the real, full content of every query/response attachment as
    // additional pages after the react-pdf summary; the summary's own
    // attachment list (plain text lines + small in-summary image
    // thumbnails, both rendered above via renderRfiPdf()) is left entirely
    // untouched; this is a separate appendix, not a replacement. Query rows
    // first, then response rows, same order the summary's own attachment
    // lists render in. The merge mechanics themselves (divider pages, per-
    // attachment failure isolation, the pdf-lib byteOffset workaround) live
    // in the shared attachment-pdf-merge util; QAQC's PDF export is the
    // second caller of the exact same function.
    const queryRows = attachmentRowsTyped.filter((a) => (a.kind ?? 'query') === 'query');
    const responseRows = attachmentRowsTyped.filter((a) => a.kind === 'response');
    const mergeableAttachments: MergeableAttachment[] = [...queryRows, ...responseRows].map((row) => ({
      filename: row.filename as string,
      storageKey: row.storageKey as string | undefined,
      typeLabel: this.attachmentTypeLabel(row),
    }));
    const buffer = await mergeAttachmentPdfs(summaryBuffer, mergeableAttachments, this.storage);

    return { buffer, filename };
  }

  // Raster-image extensions eligible for inline PDF embedding (see
  // rfi-pdf.template.ts's attachmentsBlock()): everything else (pdf,
  // docx, dwg, etc.) has no reasonable inline-image treatment and keeps the
  // existing plain "• filename (type)" text line only.
  private static readonly IMAGE_ATTACHMENT_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

  // Same label format as rfi-pdf.template.ts's own attachmentLabel() (kept
  // as a separate copy rather than exported/shared; the template's
  // version formats a full "• filename (type)" line for react-pdf, this one
  // only needs the "(type)" fragment for the divider page).
  private attachmentTypeLabel(row: Record<string, unknown>): string {
    const documentType = row.documentType as RfiDocumentType | undefined;
    const documentTypeOther = row.documentTypeOther as string | undefined;
    const typeLabel = documentType ? RFI_DOCUMENT_TYPE_LABELS[documentType] : 'Other';
    const otherSuffix = documentType === 'other' && documentTypeOther ? ` — ${documentTypeOther}` : '';
    return `${typeLabel}${otherSuffix}`;
  }

  private isImageFilename(filename: string): boolean {
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    return RfisService.IMAGE_ATTACHMENT_EXTENSIONS.has(ext);
  }

  // Resizes + re-encodes a query/response attachment image before it's
  // embedded in the PDF; a handful of multi-MB phone screenshots/photos
  // would otherwise bloat the generated PDF into something unusable. 900px
  // on the longest side / JPEG quality 78 is deliberately smaller than
  // ImageProcessingProcessor's own 1920px "preview" rendition
  // (image-processing.processor.ts): these render as a ~150x110pt
  // thumbnail card in the PDF (see rfi-pdf.template.ts), not a full-page
  // image, so there's no reason to carry more pixels than that. fit:
  // 'inside' (never 'cover'/'fill') means the image is only ever shrunk to
  // fit within the box, never cropped; aspect ratio is fully preserved
  // ("contain, not crop", per the ticket). .rotate() with no args
  // auto-applies the source image's own EXIF orientation before resizing,
  // same convention the capture-processing pipeline uses, so a sideways
  // phone photo doesn't render sideways in the PDF too.
  private async resizeAttachmentImage(buffer: Buffer): Promise<Buffer> {
    return sharp(buffer)
      .rotate()
      .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
  }

  // PNG/JPEG magic-byte sniff: the only two types the org-logo/project-
  // logo/stamp upload flows accept (see ManageMembersModal's/OrganizationSlotRow's
  // <input accept="image/jpeg,image/png">), so no need for anything fancier.
  // Defaults to JPEG when the signature doesn't match PNG, same fallback
  // rfi-xls.ts's old tryFetchImage() used for a non-PNG content-type.
  private detectImageMimeType(buffer: Buffer): string {
    const isPng = buffer.length >= 8
      && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a;
    return isPng ? 'image/png' : 'image/jpeg';
  }

  private toImageAsset(buffer?: Buffer): { base64: string; mimeType: string } | undefined {
    if (!buffer) return undefined;
    return { base64: buffer.toString('base64'), mimeType: this.detectImageMimeType(buffer) };
  }

  // Same-origin counterpart to generatePdf()'s image handling, for the XLS
  // export (apps/web/src/lib/rfi-xls.ts): exceljs's workbook.addImage()
  // needs raw image bytes, and fetching those straight from S3 presigned
  // URLs in a browser fetch() requires the bucket to send CORS headers for
  // the app's origin, which local MinIO's permissive default masks but a
  // real production bucket may not have configured. This reuses the exact
  // same this.storage.download(key).catch(() => undefined) pattern
  // generatePdf() already uses; no CORS involved at all, since the
  // browser only ever talks to this same-origin API endpoint.
  async getExportAssets(companyId: string, projectId: string, rfiId: string) {
    const { project, organizations, attachmentRows } = await this.getPdfData(companyId, projectId, rfiId);

    const [logoBuffer, stampBuffer] = await Promise.all([
      project?.logoStorageKey ? this.storage.download(project.logoStorageKey as string).catch(() => undefined) : undefined,
      project?.stampStorageKey ? this.storage.download(project.stampStorageKey as string).catch(() => undefined) : undefined,
    ]);

    const orgsBySlot = new Map((organizations as Array<Record<string, unknown>>).map(o => [o.slot as string, o]));
    const orgAssets = await Promise.all(
      PROJECT_ORGANIZATION_SLOTS.map(async (slot) => {
        const org = orgsBySlot.get(slot);
        const key = org?.logoStorageKey as string | undefined;
        const buffer = key ? await this.storage.download(key).catch(() => undefined) : undefined;
        const asset = this.toImageAsset(buffer);
        return { slot, base64: asset?.base64, mimeType: asset?.mimeType };
      }),
    );

    // Same small-thumbnail treatment generatePdf() gives image-type query/
    // response attachments (see withImageBuffer() there): reuses the
    // exact same isImageFilename()/resizeAttachmentImage() pair, just keyed
    // by attachment id instead of embedded directly into a PDF page. Only
    // image-type rows are worth the round trip; non-image attachments (pdf/
    // doc/xls/zip) have no thumbnail either way and rfi-xls.ts already
    // renders them as a plain text line.
    const imageAttachmentRows = (attachmentRows as Array<Record<string, unknown>>)
      .filter((a) => this.isImageFilename(a.filename as string));
    const attachmentAssets = await Promise.all(
      imageAttachmentRows.map(async (a) => {
        const storageKey = a.storageKey as string;
        const buffer = await this.storage.download(storageKey)
          .then((raw) => this.resizeAttachmentImage(raw))
          .catch(() => undefined);
        const asset = this.toImageAsset(buffer);
        return { id: a.id as string, base64: asset?.base64, mimeType: asset?.mimeType };
      }),
    );

    return {
      logo: this.toImageAsset(logoBuffer),
      stamp: this.toImageAsset(stampBuffer),
      organizations: orgAssets,
      attachments: attachmentAssets,
    };
  }

  async update(companyId: string, projectId: string, rfiId: string, userId: string, dto: UpdateRfiDto) {
    const existing = await this.findOne(companyId, projectId, rfiId);
    const isAnswering = dto.status === 'answered' && existing.status !== 'answered';

    // Same precedence as create(): an explicit *Level field wins; otherwise
    // derive from the legacy boolean if that was provided; otherwise leave
    // both untouched (COALESCE keeps the existing value). Kept in sync so
    // neither shape can drift from the other.
    const costImpactLevel: RfiImpactLevel | undefined =
      dto.costImpactLevel ?? (dto.costImpact !== undefined ? (dto.costImpact ? 'yes' : 'no') : undefined);
    const costImpactBool = dto.costImpactLevel !== undefined ? dto.costImpactLevel === 'yes' : dto.costImpact;
    const timeImpactLevel: RfiImpactLevel | undefined =
      dto.timeImpactLevel ?? (dto.timeImpact !== undefined ? (dto.timeImpact ? 'yes' : 'no') : undefined);
    const timeImpactBool = dto.timeImpactLevel !== undefined ? dto.timeImpactLevel === 'yes' : dto.timeImpact;

    // withTenant required; see create() above.
    const [updated] = await this.db.withTenant(companyId, sql => sql`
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
    await this.triggerRiskRecalc(companyId, projectId, rfiId);
    return updated;
  }

  async delete(companyId: string, projectId: string, rfiId: string) {
    // withTenant required; see create() above. Without it this silently
    // deletes 0 rows under RLS instead of erroring or actually deleting.
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfis WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`RFI ${rfiId} not found.`);
    await this.triggerRiskRemoval(companyId, rfiId);
    return { message: 'RFI deleted.' };
  }

  async bulkDelete(companyId: string, projectId: string, rfiIds: string[]) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfis WHERE id = ANY(${rfiIds}::uuid[]) AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    // Fired for every requested id, not just the ones result.count confirms
    // were actually found: removeEntityNode() is a no-op for an id that
    // never had a risk node, so there's nothing to gate on here.
    await Promise.all(rfiIds.map(id => this.triggerRiskRemoval(companyId, id)));
    return { deleted: result.count, failed: rfiIds.length - result.count };
  }

  // view: same 'main'/'subcontractor' split as findAll(): omitted keeps
  // today's unfiltered, whole-project summary (every pre-existing caller).
  async getSummary(companyId: string, projectId: string, view?: 'main' | 'subcontractor', viewerId?: string) {
    const isolateToViewer = await this.isViewerSubcontractor(companyId, projectId, viewerId);
    const [summary] = await this.db.withTenant(companyId, sql => sql`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = 'open') AS open,
        COUNT(*) FILTER (WHERE status = 'answered') AS answered,
        COUNT(*) FILTER (WHERE due_date < NOW() AND status NOT IN ('closed','void','answered')) AS overdue
      FROM rfis
      WHERE project_id = ${projectId} AND company_id = ${companyId}
        AND (${view ?? null}::text IS NULL
          OR (${view ?? null} = 'subcontractor' AND raised_by_organization_slot = 'subcontractor')
          OR (${view ?? null} = 'main' AND raised_by_organization_slot != 'subcontractor'))
        AND (${isolateToViewer} = false OR created_by = ${viewerId ?? null}::uuid)
    `);
    return numericCounts(summary);
  }

  // ── Reports KPI breakdown (drawing-impact rollup) ──────────────────────────
  // Sibling to getSummary() above, mirroring issues.service.ts's own
  // getKpiBreakdown()/getOpenList() pair; getSummary() itself is left
  // completely untouched (RfisPage's stat tiles already depend on its exact
  // current shape, same reasoning issues.service.ts's own comment gives for
  // not folding these into it) and is reused as-is for the new "rfis" key's
  // summary field in ReportsService.getKpis() (see §0 in the ticket: RFIs
  // join the Reports module here for the first time).
  async getKpiBreakdown(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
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
      const level = row.drawingImpactLevel as string;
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
  async getDrawingUpdatesNotApplied(companyId: string, projectId: string, limit = 50) {
    return this.db.withTenant(companyId, sql => sql`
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
  async markDrawingApplied(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if ((rfi.drawingImpactLevel as string) === 'no') {
      throw new BadRequestException('This RFI has no drawing impact to mark as applied.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET
        drawing_update_applied    = true,
        drawing_update_applied_at = NOW(),
        drawing_update_applied_by = ${userId},
        updated_at                = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.drawing_update_applied', {
      previousValue: false,
      newValue: true,
    });

    await this.triggerRiskRecalc(companyId, projectId, rfiId);
    return updated;
  }

  // Reverse of markDrawingApplied() above, for correcting a mistaken mark;
  // same permission gate, same 'no'-impact guard.
  async markDrawingNotApplied(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if ((rfi.drawingImpactLevel as string) === 'no') {
      throw new BadRequestException('This RFI has no drawing impact to mark as not applied.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET
        drawing_update_applied    = false,
        drawing_update_applied_at = NULL,
        drawing_update_applied_by = NULL,
        updated_at                = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.drawing_update_unapplied', {
      previousValue: true,
      newValue: false,
    });

    await this.triggerRiskRecalc(companyId, projectId, rfiId);
    return updated;
  }

  // A separate milestone from applied/not-applied above: whether the
  // updated drawing/model was actually distributed to the site team, not
  // just updated. Same guard, same permission gate, same reasoning.
  async markDrawingSentToSite(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if ((rfi.drawingImpactLevel as string) === 'no') {
      throw new BadRequestException('This RFI has no drawing/model update to send to the site team.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET
        drawing_update_sent_to_site    = true,
        drawing_update_sent_to_site_at = NOW(),
        drawing_update_sent_to_site_by = ${userId},
        updated_at                     = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.drawing_sent_to_site', {
      previousValue: false,
      newValue: true,
    });

    return updated;
  }

  // Reverse of markDrawingSentToSite() above, for correcting a mistaken mark.
  async markDrawingNotSentToSite(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if ((rfi.drawingImpactLevel as string) === 'no') {
      throw new BadRequestException('This RFI has no drawing/model update to mark as not sent.');
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET
        drawing_update_sent_to_site    = false,
        drawing_update_sent_to_site_at = NULL,
        drawing_update_sent_to_site_by = NULL,
        updated_at                     = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.drawing_not_sent_to_site', {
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
  async remindDrawingUpdate(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    if ((rfi.drawingImpactLevel as string) === 'no') {
      throw new BadRequestException('This RFI has no drawing impact -- there is nothing to remind about.');
    }
    if (rfi.drawingUpdateApplied) {
      throw new BadRequestException('The drawing update for this RFI has already been applied.');
    }

    const targetUserId = (rfi.drawingUpdateOwnerId as string | null) ?? (rfi.assignedTo as string | null);
    if (!targetUserId) {
      throw new BadRequestException('Set a drawing update owner or assignee on this RFI before sending a reminder.');
    }

    await this.notifications.create(companyId, {
      userId: targetUserId,
      type: 'rfi_drawing_update_reminder',
      title: `Reminder: drawing update needed for RFI ${rfi.rfiNumber as string}: ${rfi.subject as string}`,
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
  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: RfiAttachmentUploadUrlDto) {
    const ext = dto.filename.split('.').pop()?.toLowerCase() ?? '';
    if (!ATTACHMENT_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `File type ".${ext}" is not supported. Allowed: ${[...ATTACHMENT_ALLOWED_EXTENSIONS].join(', ')}.`,
      );
    }
    if (dto.sizeBytes > ATTACHMENT_MAX_SIZE) {
      throw new BadRequestException(
        `File too large (${(dto.sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${ATTACHMENT_MAX_SIZE / 1024 / 1024} MB.`,
      );
    }

    const key = this.storage.generateKey(companyId, projectId, 'rfi-attachments', dto.filename);
    const { uploadUrl } = await this.storage.getUploadUrl(key, 'application/octet-stream', dto.sizeBytes);
    return { uploadUrl, storageKey: key };
  }

  // Step 2: client already PUT the bytes to `storageKey` from step 1;
  // this registers it as a new rfi_attachments row. kind/documentType/etc.
  // are all optional; omitting them keeps the DB defaults ('query'/'other')
  // from migration 028, so older callers that don't know about kinds yet
  // still work unchanged.
  async addAttachment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiAttachmentDto) {
    // H-1 fix: @RequireProjectPermission('manage_project_records') at the
    // controller only confirms the caller has that permission on the
    // :projectId named in the URL; it says nothing about whether rfiId
    // actually belongs to that project. findOne() is the real check (same
    // boundary addComment() already used correctly above).
    await this.findOne(companyId, projectId, rfiId);

    // Real post-upload size enforcement: the client-declared dto.sizeBytes
    // was only ever checked against the limit at upload-url time (see
    // getAttachmentUploadUrl() above); it is not trusted for persistence.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['rfi-attachments']);
    const actualSizeBytes = await this.storage.getObjectSize(dto.storageKey);
    if (actualSizeBytes === null) {
      throw new BadRequestException('Uploaded file not found in storage. Complete the upload before adding the attachment.');
    }
    if (actualSizeBytes > ATTACHMENT_MAX_SIZE) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new BadRequestException(
        `Uploaded file (${(actualSizeBytes / 1024 / 1024).toFixed(1)} MB) exceeds the ${ATTACHMENT_MAX_SIZE / 1024 / 1024} MB ` +
        'limit for an attachment. The upload has been rejected and removed.',
      );
    }

    const [attachment] = await this.db.withTenant(companyId, sql => sql`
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

  async getAttachments(companyId: string, projectId: string, rfiId: string) {
    // H-1 fix: see addAttachment()'s identical comment above.
    await this.findOne(companyId, projectId, rfiId);
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT ra.*, u.first_name || ' ' || u.last_name AS uploaded_by_name
      FROM rfi_attachments ra
      LEFT JOIN users u ON u.id = ra.uploaded_by
      WHERE ra.rfi_id = ${rfiId} AND ra.company_id = ${companyId}
      ORDER BY ra.uploaded_at DESC
    `);
    // Resolve storage keys to live presigned read URLs at read time;
    // never persist a URL that can expire, same convention as everywhere
    // else in this codebase.
    const urls = await this.storage.resolveUrls(rows.map(r => r.storageKey as string));
    return rows.map(r => ({ ...r, attachmentReadUrl: urls.get(r.storageKey as string) }));
  }

  async deleteAttachment(companyId: string, projectId: string, rfiId: string, attachmentId: string) {
    // H-1 fix: see addAttachment()'s identical comment above.
    await this.findOne(companyId, projectId, rfiId);
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfi_attachments
      WHERE id = ${attachmentId} AND rfi_id = ${rfiId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`Attachment ${attachmentId} not found.`);
    return { message: 'Attachment deleted.' };
  }

  // ── Workflow (Phase 1) ──────────────────────────────────────────────────────
  // Resource-level authorization for submit(): "is the creator" can't be
  // expressed by the route-level ProjectPermissionGuard alone (a creator
  // with no grant must still be able to submit their own RFI), so this calls
  // through to ProjectAuthorizationService (the same shared check the guard
  // itself uses: super_admin, project_lead, manage_rfis grant) for the
  // "not the creator" branch. The four reviewer-only transitions below
  // (requestClarification/respond/close/reopen) are gated at the route with
  // @RequireProjectPermission('manage_rfis') instead; that guard already
  // covers this exact same bypass set, so those methods don't repeat it.
  private canManageRfiReview(companyId: string, companyRole: string, projectId: string, userId: string): Promise<boolean> {
    return this.projectAuth.hasProjectPermission(companyId, companyRole, userId, projectId, 'manage_rfis');
  }

  // Deterministic, unique-per-RFI stamp sequence: counts how many RFIs in
  // this project already carry a stamp in the given column and adds one.
  // Format: `{rfiNumber}-Q-{seq}` / `{rfiNumber}-A-{seq}`, zero-padded to 3
  // digits (judgment call; ticket left the exact format open as long as
  // it's deterministic and unique per RFI; documented here for review).
  private async nextStampSequence(companyId: string, projectId: string, column: 'query_stamp' | 'answer_stamp'): Promise<number> {
    const [row] = await this.db.withTenant(companyId, sql => (
      column === 'query_stamp'
        ? sql`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND query_stamp IS NOT NULL`
        : sql`SELECT COUNT(*) AS n FROM rfis WHERE project_id = ${projectId} AND answer_stamp IS NOT NULL`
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
  async submit(companyId: string, projectId: string, rfiId: string, userId: string, userRole: string) {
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

    const oldStatus = rfi.status as string;
    if (oldStatus !== 'draft') {
      throw new BadRequestException(`RFI cannot be submitted from status '${oldStatus}'. Only a 'draft' RFI can be submitted.`);
    }

    const seq = await this.nextStampSequence(companyId, projectId, 'query_stamp');
    const queryStamp = `${rfi.rfiNumber as string}-Q-${String(seq).padStart(3, '0')}`;

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET status = 'submitted', query_stamp = ${queryStamp}, updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.submitted', {
      previousValue: oldStatus,
      newValue: 'submitted',
    });

    if (updated.assignedTo && updated.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: updated.assignedTo as string,
        type: 'rfi_submitted',
        title: `RFI ${rfi.rfiNumber as string} was submitted: ${rfi.subject as string}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(updated.priority as string | null),
        actionRequired: true,
      });
    }

    return updated;
  }

  // (submitted|open|under_review) -> awaiting_clarification. Route-gated
  // with @RequireProjectPermission('manage_rfis'): reviewer-only, no
  // creator bypass, so no additional check here.
  async requestClarification(companyId: string, projectId: string, rfiId: string, userId: string, dto: RequestClarificationDto) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
    if (!CLARIFICATION_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'awaiting_clarification' from status '${oldStatus}'.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET status = 'awaiting_clarification', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(
      companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.clarification_requested',
      { previousValue: oldStatus, newValue: 'awaiting_clarification' },
      { reasonText: dto.reason },
    );

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: 'rfi_clarification_requested',
        title: `Clarification requested on RFI ${rfi.rfiNumber as string}: ${rfi.subject as string}`,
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
  async respond(companyId: string, projectId: string, rfiId: string, userId: string, dto: RespondToRfiDto, externalActor?: ExternalActorAttribution) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
    if (!RESPOND_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'responded' from status '${oldStatus}'.`);
    }

    const seq = await this.nextStampSequence(companyId, projectId, 'answer_stamp');
    const answerStamp = `${rfi.rfiNumber as string}-A-${String(seq).padStart(3, '0')}`;

    const [updated] = await this.db.withTenant(companyId, sql => sql`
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
    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.response_submitted', {
      previousValue: oldStatus,
      newValue: 'responded',
    }, externalActor ? { externalActor } : null);
    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.answer_stamp_generated', {
      previousValue: null,
      newValue: answerStamp,
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: 'rfi_responded',
        title: `RFI ${rfi.rfiNumber as string} was answered: ${rfi.subject as string}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: toNotificationPriority(updated.priority as string | null),
        actionRequired: true,
      });
    }

    return updated;
  }

  // (responded|answered) -> under_review. The "PMC or client reviews the
  // answer" stage; the status value has existed in the CHECK constraint
  // and RESPOND_SOURCE_STATUSES since migration 028, but nothing ever
  // transitioned an RFI into it until now. Route-gated with
  // @RequireProjectPermission('manage_rfis') for the internal front door;
  // the external front door (RfiExternalAccessService) calls this same
  // method under a 'review'-action token instead of duplicating the state
  // machine.
  async submitForReview(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
    if (!REVIEW_SOURCE_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI cannot move to 'under_review' from status '${oldStatus}'.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET status = 'under_review', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.review_submitted', {
      previousValue: oldStatus,
      newValue: 'under_review',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: 'rfi_review_submitted',
        title: `RFI ${rfi.rfiNumber as string} sent for review: ${rfi.subject as string}`,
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
  // predecessor to respond() (RESPOND_SOURCE_STATUSES), so the engineer can
  // simply re-answer and the RFI can be sent for review again. Because of
  // that, `comment` is required on rejection for the same reason
  // RequestClarificationDto.reason is required; see DecideReviewDto.
  // Route-gated with @RequireProjectPermission('manage_rfis') internally;
  // the external 'review'-action front door calls this same method,
  // passing externalActor so the audit row attributes correctly.
  async decideReview(companyId: string, projectId: string, rfiId: string, userId: string, dto: DecideReviewDto, externalActor?: ExternalActorAttribution) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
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
    const [updated] = await this.db.withTenant(companyId, sql => sql`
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
      companyId, projectId, userId, rfiId, rfi.subject as string,
      dto.decision === 'approved' ? 'rfi.review_approved' : 'rfi.review_rejected',
      { previousValue: oldStatus, newValue: newStatus },
      metadata,
    );

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: dto.decision === 'approved' ? 'rfi_review_approved' : 'rfi_review_rejected',
        title: dto.decision === 'approved'
          ? `RFI ${rfi.rfiNumber as string} approved and closed: ${rfi.subject as string}`
          : `RFI ${rfi.rfiNumber as string} review rejected, needs clarification: ${rfi.subject as string}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'approval',
        priority: dto.decision === 'approved' ? 'normal' : 'high',
        actionRequired: dto.decision !== 'approved',
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, rfiId);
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
  async close(companyId: string, projectId: string, rfiId: string, userId: string, organizationSlot?: string, externalActor?: ExternalActorAttribution) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
    if (RFI_TERMINAL_STATUSES.has(oldStatus)) {
      throw new BadRequestException(`RFI is already in a terminal status ('${oldStatus}') and cannot be closed again.`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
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

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.closed', {
      previousValue: oldStatus,
      newValue: 'closed',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: 'rfi_closed',
        title: `RFI ${rfi.rfiNumber as string} was closed: ${rfi.subject as string}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'normal',
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, rfiId);
    return updated;
  }

  // closed -> responded only. Judgment call: always reopens to 'responded'
  // rather than reading the prior status (which could have been 'answered')
  // off the most recent 'rfi.closed' audit_log row; the ticket explicitly
  // allowed either; this is the simpler, deterministic option. Route-gated
  // with @RequireProjectPermission('manage_rfis').
  async reopen(companyId: string, projectId: string, rfiId: string, userId: string) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const oldStatus = rfi.status as string;
    if (oldStatus !== 'closed') {
      throw new BadRequestException(`Only a 'closed' RFI can be reopened (current status: '${oldStatus}').`);
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfis SET status = 'responded', updated_at = NOW()
      WHERE id = ${rfiId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.writeRfiAudit(companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.reopened', {
      previousValue: oldStatus,
      newValue: 'responded',
    });

    if (rfi.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: rfi.createdBy as string,
        type: 'rfi_reopened',
        title: `RFI ${rfi.rfiNumber as string} was reopened: ${rfi.subject as string}`,
        resourceType: 'rfi',
        projectId,
        resourceId: rfiId,
        createdBy: userId,
        category: 'rfi',
        priority: 'high',
        actionRequired: true,
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, rfiId);
    return updated;
  }

  // ── Comments ─────────────────────────────────────────────────────────────
  // externalActor: present only when called through an rfi_external_access
  // link (RfiExternalAccessService), which also builds `dto.organizationSlot`
  // from that link's own row rather than trusting any value an external
  // caller could otherwise claim; see that service's commentExternal().
  async addComment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiCommentDto, externalActor?: ExternalActorAttribution) {
    const rfi = await this.findOne(companyId, projectId, rfiId);

    const [comment] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO rfi_comments (rfi_id, company_id, user_id, organization_slot, body)
      VALUES (${rfiId}, ${companyId}, ${userId}, ${dto.organizationSlot ?? null}, ${dto.body})
      RETURNING *
    `);

    await this.writeRfiAudit(
      companyId, projectId, userId, rfiId, rfi.subject as string, 'rfi.comment_added',
      { previousValue: null, newValue: dto.body },
      externalActor ? { commentId: comment.id, externalActor } : { commentId: comment.id },
    );

    // Notify created_by + assigned_to, deduped; same person (and never
    // the commenter themself) only gets notified once.
    const recipients = new Set<string>();
    if (rfi.createdBy && rfi.createdBy !== userId) recipients.add(rfi.createdBy as string);
    if (rfi.assignedTo && rfi.assignedTo !== userId) recipients.add(rfi.assignedTo as string);

    for (const recipientId of recipients) {
      await this.notifications.create(companyId, {
        userId: recipientId,
        type: 'rfi_comment_added',
        title: `New comment on RFI ${rfi.rfiNumber as string}: ${rfi.subject as string}`,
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

  async getComments(companyId: string, projectId: string, rfiId: string) {
    // H-1 fix: see addAttachment()'s identical comment above.
    await this.findOne(companyId, projectId, rfiId);
    return this.db.withTenant(companyId, sql => sql`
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
  async getNoticeLetter(companyId: string, projectId: string, rfiId: string) {
    const [letter] = await this.db.withTenant(companyId, sql => sql`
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
  async upsertNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string, dto: UpsertRfiNoticeLetterDto) {
    const rfi = await this.findOne(companyId, projectId, rfiId);
    const costImpactLevel = (rfi.costImpactLevel as string | null | undefined) ?? 'no';
    const timeImpactLevel = (rfi.timeImpactLevel as string | null | undefined) ?? 'no';
    if (costImpactLevel === 'no' && timeImpactLevel === 'no') {
      throw new BadRequestException('Only RFIs with a cost or time impact can have a notice letter.');
    }

    const [letter] = await this.db.withTenant(companyId, sql => sql`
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
  async shareNoticeLetter(companyId: string, projectId: string, rfiId: string, userId: string) {
    const letter = await this.getNoticeLetter(companyId, projectId, rfiId);
    if (!letter) throw new NotFoundException(`No notice letter exists yet for RFI ${rfiId}.`);

    const rfi = await this.findOne(companyId, projectId, rfiId);
    const subject = `Notice: RFI ${(rfi.rfiNumber as string) ?? rfi.id} — ${rfi.subject as string}`;

    await this.messaging.create(companyId, userId, {
      subject,
      body: letter.body as string,
      recipientUserIds: [letter.recipientUserId as string],
      projectId,
    });

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE rfi_notice_letters
      SET status = 'shared', shared_at = NOW(), shared_by = ${userId}
      WHERE id = ${letter.id}
      RETURNING *
    `);
    return updated;
  }

  // Much simpler than generatePdf() above; a notice letter has no
  // attachments of its own, so this is a single branded-letterhead render
  // with no attachment-merging step.
  async generateNoticeLetterPdf(companyId: string, projectId: string, rfiId: string): Promise<{ buffer: Buffer; filename: string }> {
    const letter = await this.getNoticeLetter(companyId, projectId, rfiId);
    if (!letter) throw new NotFoundException(`No notice letter exists yet for RFI ${rfiId}.`);

    const rfi = await this.findOne(companyId, projectId, rfiId);
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT name, code, logo_storage_key FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);

    // Never blocks on missing branding: same
    // this.storage.download(key).catch(() => undefined) convention as
    // generatePdf() above.
    const logoBuffer = project?.logoStorageKey
      ? await this.storage.download(project.logoStorageKey as string).catch(() => undefined)
      : undefined;

    const buffer = await renderNoticeLetterPdf({
      projectName: (project?.name as string) ?? '—',
      projectCode: project?.code as string | undefined,
      logoBuffer,
      body: letter.body as string,
    });

    const filename = `${(rfi.rfiNumber as string) ?? rfiId}-notice-letter.pdf`;
    return { buffer, filename };
  }
}
