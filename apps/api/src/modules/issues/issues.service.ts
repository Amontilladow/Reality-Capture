import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import { NotificationsService, toNotificationPriority } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { WebhooksService } from '../webhooks/webhooks.service';
import type { CreateIssueDto } from './dto/create-issue.dto';
import type { UpdateIssueDto } from './dto/update-issue.dto';
import type { AddActivityDto } from './dto/add-activity.dto';
import type { ForwardIssueDto } from './dto/forward-issue.dto';
import type { ForceStatusDto } from './dto/force-status.dto';
import type { BulkCloseIssuesDto } from './dto/bulk-close-issues.dto';
import type { BroadcastReminderDto } from './dto/broadcast-reminder.dto';
import type { UserReminderDto } from './dto/user-reminder.dto';
import type { WarnUserDto } from './dto/warn-user.dto';
import type { ScheduleIssueReminderDto } from './dto/schedule-issue-reminder.dto';
import type { IssueAttachmentUploadUrlDto } from './dto/issue-attachment-upload-url.dto';
import type { AddIssueAttachmentDto } from './dto/add-issue-attachment.dto';
import { ATTACHMENT_MAX_SIZE as ISSUE_ATTACHMENT_MAX_SIZE, ATTACHMENT_ALLOWED_EXTENSIONS as ISSUE_ATTACHMENT_ALLOWED_EXTENSIONS } from '../../common/constants/attachment-limits';
import {
  COMPANY_ROLE_WEIGHT, getOrgCategory, categoryCan, ISSUE_OPERATIONAL_CLOSE_ROLES, ISSUE_FINAL_STATUSES,
  type PaginationQuery, type CompanyRole, type IssueViewerActions, type IssueListItem, type IssueSummary, type IssueDashboard, type IssueDashboardPerson,
} from '@engineeringos/types';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { errorMessage } from '../../common/exceptions/error-message';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';


const ISSUE_SCREENSHOT_MAX_SIZE = 5 * 1024 * 1024; // 5 MB: matches getScreenshotUploadUrl()'s existing figure

// Resolved (verified by its creator) and closed (signed off) are the two
// statuses the owner means by "closed": neither may ever go back to open.
// Void is a parking status that update() deliberately allows to be undone.
function isClosedIssueStatus(status: unknown): boolean {
  return status === 'resolved' || status === 'closed';
}

function closedIssueError() {
  return new BadRequestException({
    code: 'ISSUE_CLOSED',
    message: 'This issue is verified and closed. It cannot be reopened or reassigned; raise a new issue if the problem comes back.',
  });
}

@Injectable()
export class IssuesService {
  private readonly logger = new Logger(IssuesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiClient: AiClientService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly riskSync: RiskEntitySync,
    private readonly webhooks: WebhooksService,
    private readonly projectAuth: ProjectAuthorizationService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  // Owner's rule (19 Dec 2026): "I cannot accept that an issue which is
  // already closed to come back and open again." Once an issue is finished
  // (resolved, closed or void), every pending action-required notification
  // about it closes, escalations included, and its scheduled reminders that
  // have not fired yet are cancelled, so nothing escalates or nags about it
  // afterwards. Best-effort: the status change has already been saved, so a
  // failure here must not turn into an error for the person who closed it;
  // NotificationEscalationService's sweep closes anything left behind.
  private async closeOutPendingNotifications(companyId: string, issueId: string): Promise<void> {
    try {
      await this.notifications.resolveForResource(companyId, 'issue', issueId);
      await this.db.withTenant(companyId, sql => sql`
        DELETE FROM issue_reminders
        WHERE issue_id = ${issueId} AND company_id = ${companyId}
          AND scheduled_for IS NOT NULL AND sent_at IS NULL
      `);
    } catch (err) {
      this.logger.warn(`Closing pending notifications failed for issue ${issueId}: ${errorMessage(err)}`);
    }
  }

  // ── Generate issue number ─────────────────────────────────────────────────
  // Sequential per (project, discipline): {projectCode}-{disciplineCode}-{0001}.
  // Previously keyed off issue type ({projectCode}-{typeCode}-{0001}); this
  // ticket (2a) moves numbering to discipline to match the reference
  // issue-tracker's scheme. Existing rows' issue_number values are left
  // untouched; this only affects newly created issues.
  private async generateIssueNumber(companyId: string, projectId: string, discipline: string): Promise<string> {
    return this.db.withTenant(companyId, async (sql) => {
      const [proj] = await sql`SELECT code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      const prefix = (proj?.code as string ?? 'PRJ').toUpperCase();
      // The issue_discipline_enum values (MEP, ARC, STR, CIV, ELE, INFRA,
      // LANDSCAPE, OTHER) are already short codes; used directly, no
      // separate code-lookup table needed.
      const disciplineCode = discipline.toUpperCase();
      const [cnt] = await sql`
        SELECT COUNT(*) AS n FROM issues WHERE project_id = ${projectId} AND discipline = ${discipline} AND company_id = ${companyId}`;
      const seq = String(Number(cnt.n) + 1).padStart(4, '0');
      return `${prefix}-${disciplineCode}-${seq}`;
    });
  }

  // F4: assignment was previously accepted for any UUID with no check that
  // the user is even on this project; holding manage_issues lets a caller
  // reassign to someone with no visibility into the project at all, which
  // defeats "assign to a subcontractor" as a meaningful access boundary.
  // project_members is the single source of truth for project membership
  // (project_lead is a role value within it, not a separate table/column;
  // see projects.service.ts's own createProject()).
  private async assertAssigneeIsProjectMember(companyId: string, projectId: string, assigneeId: string): Promise<void> {
    // Eligible = anyone the project-access policy admits to this project (all-projects roles, project
    // members, explicit grants), active only; see ProjectAccessService.listAssignableUsers().
    const eligible = await this.projectAccess.isAssignableUser(companyId, projectId, assigneeId);
    if (!eligible) {
      throw new BadRequestException({
        code: 'ASSIGNEE_NOT_PROJECT_MEMBER',
        message: 'This issue can only be assigned to an active person who has access to this project.',
      });
    }
  }

  // ── Create ────────────────────────────────────────────────────────────────
  async create(companyId: string, projectId: string, userId: string, dto: CreateIssueDto) {
    await assertProjectInCompany(this.db, companyId, projectId);

    // Real post-upload size enforcement for the optional BIM-viewer
    // screenshot; getScreenshotUploadUrl() below signs a max size but
    // (like every presigned PUT in this codebase) can't enforce it at the
    // signature level. Verify the actual object before it's ever persisted
    // or queued.
    if (dto.screenshotStorageKey) {
      assertStorageKeyOwnedBy(dto.screenshotStorageKey, companyId, projectId, ['issues']);
      await verifyUploadedSize(this.storage, dto.screenshotStorageKey, ISSUE_SCREENSHOT_MAX_SIZE, { noun: 'screenshot', before: 'creating the issue' });
    }

    if (dto.assignedTo) await this.assertAssigneeIsProjectMember(companyId, projectId, dto.assignedTo);

    await this.assertLinkedResourcesInProject(companyId, projectId, {
      buildingId: dto.buildingId, levelId: dto.levelId, locationId: dto.locationId,
      elementId: dto.elementId, captureId: dto.captureId, drawingId: dto.drawingId,
    });

    const issueNumber = await this.generateIssueNumber(companyId, projectId, dto.discipline);

    const [issue] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO issues (
        company_id, project_id, building_id, level_id, location_id, element_id,
        issue_type, issue_number, title, description, priority, discipline, category, trade,
        specification_ref, status, assigned_to, responsible_company, deadline,
        capture_id, drawing_id, pos_x_norm, pos_y_norm, hotspot_yaw, hotspot_pitch,
        tags, created_by, model_id, camera_pos_x, camera_pos_y, camera_pos_z,
        camera_target_x, camera_target_y, camera_target_z, screenshot_storage_key
      ) VALUES (
        ${companyId}, ${projectId}, ${dto.buildingId ?? null}, ${dto.levelId ?? null},
        ${dto.locationId ?? null}, ${dto.elementId ?? null},
        ${dto.issueType}, ${issueNumber}, ${dto.title}, ${dto.description ?? null},
        ${dto.priority ?? 'medium'}, ${dto.discipline}, ${dto.category ?? null}, ${dto.trade ?? null},
        ${dto.specificationRef ?? null}, 'open',
        ${dto.assignedTo ?? null}, ${dto.responsibleCompany ?? null},
        ${dto.deadline},
        ${dto.captureId ?? null}, ${dto.drawingId ?? null},
        ${dto.posXNorm ?? null}, ${dto.posYNorm ?? null},
        ${dto.hotspotYaw ?? null}, ${dto.hotspotPitch ?? null},
        ${dto.tags ? JSON.stringify(dto.tags) : '{}'}, ${userId},
        ${dto.modelId ?? null}, ${dto.cameraPosX ?? null}, ${dto.cameraPosY ?? null}, ${dto.cameraPosZ ?? null},
        ${dto.cameraTargetX ?? null}, ${dto.cameraTargetY ?? null}, ${dto.cameraTargetZ ?? null},
        ${dto.screenshotStorageKey ?? null}
      )
      RETURNING *`);

    // Log creation activity
    await this.addActivity(companyId, projectId, issue.id as string, userId, {
      activityType: 'comment',
      content: `Issue created: ${issueNumber}`,
    });

    void this.webhooks.emitEvent(companyId, 'issue.created', { issue });

    // Notify assignee if set
    if (dto.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'issue_assigned',
        title: `You were assigned to issue ${issueNumber}: ${dto.title}`,
        resourceType: 'issue',
        resourceId: issue.id as string,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(issue.priority as string | null),
        actionRequired: true,
      });
    }

    // Make the issue searchable via AI search/assistant. Fire-and-forget;
    // never blocks or fails the create response if the AI service is down.
    this.aiClient.ingestIssue({
      id: issue.id as string,
      companyId,
      projectId,
      title: issue.title as string,
      issueNumber: (issue.issueNumber as string | null) ?? issueNumber,
      description: issue.description as string | null,
      issueType: issue.issueType as string,
      priority: issue.priority as string | null,
      status: issue.status as string,
      discipline: issue.discipline as string | null,
    });

    await this.riskSync.recalc(companyId, projectId, 'issue', issue.id as string);
    return issue;
  }

  // ── List ──────────────────────────────────────────────────────────────────
  // Owner's org-category RBAC sprint, "critical" subcontractor isolation:
  // one subcontractor account must never read another's issues, even on the
  // same project (the matrix's "Subcontractor: C,V; own company's issues
  // only"). Same pattern as RfisService's own isViewerSubcontractor();
  // kept as a private duplicate here rather than a shared util, matching
  // how ownership checks are already scoped per-module in this codebase
  // (e.g. SubcontractorRfiAccessService is RFI-specific, not generic).
  private async isViewerSubcontractor(companyId: string, projectId: string, viewerId: string | undefined): Promise<boolean> {
    if (!viewerId) return false;
    const [membership] = await this.db.withTenant(companyId, sql => sql`
      SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${viewerId}
    `);
    return membership?.role === 'subcontractor';
  }

  async findAll(companyId: string, projectId: string, query: PaginationQuery & {
    status?: string; priority?: string; issueType?: string;
    assignedTo?: string; locationId?: string; elementId?: string;
    discipline?: string; dateFrom?: string; dateTo?: string;
    overdue?: boolean; myIssues?: boolean; openOnly?: boolean; userId?: string;
  }) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const isolateToViewer = await this.isViewerSubcontractor(companyId, projectId, query.userId);

    // F4: `overdue`/`myIssues` arrive over the wire as the query-string
    // STRING "true"/"false"; `@Query()` here has no decorated DTO class
    // for the global ValidationPipe's transform step to coerce against, so
    // `query.overdue` is never actually converted to a real boolean before
    // this point. That alone would just be a silent no-op (a truthy string
    // interpolated into `NOT ${...}` below), but it's worse than that:
    // confirmed by direct reproduction against postgres.js, a JS *string*
    // bound as a parameter and cast with `::boolean` in SQL comes back
    // `false` for every input ('true', 'false', 'hello', 't' all cast to
    // `false`): a real serialization bug, not just a missing cast. A
    // real JS *boolean* bound the same way behaves correctly. Coercing
    // here, before the value ever reaches the SQL template, is the fix.
    const overdue = query.overdue === true || (query.overdue as unknown) === 'true';
    const myIssues = query.myIssues === true || (query.myIssues as unknown) === 'true';
    // openOnly: the Issues list's default "Open" view, so resolved, closed
    // and void issues stop crowding it (user test 19 Dec 2026).
    const openOnly = query.openOnly === true || (query.openOnly as unknown) === 'true';

    const rows = await this.db.withTenant(companyId, sql => sql<IssueListItem[]>`
      SELECT
        i.*,
        u_creator.first_name || ' ' || u_creator.last_name AS created_by_name,
        u_assignee.first_name || ' ' || u_assignee.last_name AS assigned_to_name,
        u_assignee.avatar_url AS assigned_to_avatar,
        loc.name AS location_name,
        bld.name AS building_name,
        lvl.name AS level_name,
        COUNT(*) OVER() AS full_count
      FROM issues i
      LEFT JOIN users u_creator  ON u_creator.id  = i.created_by
      LEFT JOIN users u_assignee ON u_assignee.id = i.assigned_to
      LEFT JOIN locations loc ON loc.id = i.location_id
      LEFT JOIN buildings bld ON bld.id = i.building_id
      LEFT JOIN levels lvl    ON lvl.id = i.level_id
      WHERE i.project_id  = ${projectId}
        AND i.company_id  = ${companyId}
        AND (${query.status ?? null}::text IS NULL OR i.status = ${query.status ?? null})
        AND (${query.priority ?? null}::text IS NULL OR i.priority = ${query.priority ?? null})
        AND (${query.issueType ?? null}::text IS NULL OR i.issue_type = ${query.issueType ?? null})
        AND (${query.discipline ?? null}::text IS NULL OR i.discipline = ${query.discipline ?? null})
        AND (${query.assignedTo ?? null}::uuid IS NULL OR i.assigned_to = ${query.assignedTo ?? null}::uuid)
        AND (${query.locationId ?? null}::uuid IS NULL OR i.location_id = ${query.locationId ?? null}::uuid)
        AND (${query.elementId ?? null}::uuid IS NULL OR i.element_id = ${query.elementId ?? null}::uuid)
        AND (${query.dateFrom ?? null}::timestamptz IS NULL OR i.created_at >= ${query.dateFrom ?? null}::timestamptz)
        AND (${query.dateTo ?? null}::timestamptz IS NULL OR i.created_at <= ${query.dateTo ?? null}::timestamptz)
        AND (NOT ${overdue} OR ((CASE WHEN i.deadline = date_trunc('day', i.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN i.deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE i.deadline END) < NOW() AND i.status NOT IN ('resolved','closed','void')))
        AND (NOT ${myIssues} OR i.assigned_to = ${query.userId ?? null}::uuid)
        AND (NOT ${openOnly} OR i.status NOT IN ('resolved','closed','void'))
        AND (${query.search ?? null}::text IS NULL OR
          to_tsvector('english', i.title || ' ' || coalesce(i.description,''))
          @@ plainto_tsquery('english', ${query.search ?? null}))
        AND (${isolateToViewer} = false OR i.created_by = ${query.userId ?? null}::uuid)
      ORDER BY
        CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        i.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  // ── Find one ──────────────────────────────────────────────────────────────
  // viewerId is optional and only matters for subcontractor isolation (see
  // isViewerSubcontractor() above): every internal caller (update/close/
  // delete/forward/...) omits it and is completely unaffected; only the
  // controller's own GET :id route passes it.
  async findOne(companyId: string, projectId: string, issueId: string, viewerId?: string) {
    const [issue] = await this.db.withTenant(companyId, sql => sql`
      SELECT i.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        u_a.avatar_url AS assigned_to_avatar,
        loc.name AS location_name, bld.name AS building_name, lvl.name AS level_name,
        be.ifc_type AS element_type, be.ifc_name AS element_name,
        be.ifc_guid AS element_guid, be.model_id AS element_model_id
      FROM issues i
      LEFT JOIN users u_c ON u_c.id = i.created_by
      LEFT JOIN users u_a ON u_a.id = i.assigned_to
      LEFT JOIN locations loc ON loc.id = i.location_id
      LEFT JOIN buildings bld ON bld.id = i.building_id
      LEFT JOIN levels lvl    ON lvl.id = i.level_id
      LEFT JOIN bim_elements be ON be.id = i.element_id
      WHERE i.id = ${issueId} AND i.project_id = ${projectId} AND i.company_id = ${companyId}
    `);
    if (!issue) throw new NotFoundException(`Issue ${issueId} not found.`);
    // Unlike RFIs (which has an explicit "Main Contractor's RFIs, read-only"
    // window for subcontractors), the owner's Issues/Snags matrix row grants
    // Subcontractor nothing beyond "own company's issues only"; so a
    // subcontractor viewer is isolated from EVERY issue they didn't create
    // themselves, not just other subcontractors'.
    if (issue.createdBy !== viewerId && await this.isViewerSubcontractor(companyId, projectId, viewerId)) {
      throw new NotFoundException(`Issue ${issueId} not found.`);
    }
    if (issue.screenshotStorageKey) {
      return { ...issue, screenshotUrl: await this.storage.getReadUrl(issue.screenshotStorageKey as string) };
    }
    return issue;
  }

  // Ownership check for sub-resource routes (activities, evidence, attachments):
  // the issue must belong to this project, without findOne()'s full join.
  private async assertIssueInProject(companyId: string, projectId: string, issueId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM issues WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException(`Issue ${issueId} not found.`);
  }

  // Every optional cross-resource reference (building/level/location/element/
  // capture/drawing) must belong to this project, or findOne() would join
  // another project's names onto this issue. Only provided refs are checked,
  // so update()'s elementId: null unlink is unaffected.
  private async assertLinkedResourcesInProject(companyId: string, projectId: string, refs: {
    buildingId?: string | null; levelId?: string | null; locationId?: string | null;
    elementId?: string | null; captureId?: string | null; drawingId?: string | null;
  }): Promise<void> {
    if (refs.buildingId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM buildings WHERE id = ${refs.buildingId ?? null} AND project_id = ${projectId} AND company_id = ${companyId}
      `);
      if (!row) throw new NotFoundException(`Building ${refs.buildingId} not found.`);
    }
    if (refs.levelId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT lvl.id FROM levels lvl JOIN buildings b ON b.id = lvl.building_id
        WHERE lvl.id = ${refs.levelId ?? null} AND b.project_id = ${projectId} AND b.company_id = ${companyId}
      `);
      if (!row) throw new NotFoundException(`Level ${refs.levelId} not found.`);
    }
    if (refs.locationId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT loc.id FROM locations loc
        LEFT JOIN levels lvl ON lvl.id = loc.level_id
        LEFT JOIN buildings b ON b.id = lvl.building_id
        LEFT JOIN drawings d ON d.id = loc.drawing_id
        WHERE loc.id = ${refs.locationId ?? null} AND loc.company_id = ${companyId}
          AND COALESCE(b.project_id, d.project_id) = ${projectId}
      `);
      if (!row) throw new NotFoundException(`Location ${refs.locationId} not found.`);
    }
    if (refs.elementId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM bim_elements WHERE id = ${refs.elementId ?? null} AND project_id = ${projectId} AND company_id = ${companyId}
      `);
      if (!row) throw new NotFoundException(`BIM element ${refs.elementId} not found.`);
    }
    if (refs.captureId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM captures WHERE id = ${refs.captureId ?? null} AND project_id = ${projectId} AND company_id = ${companyId}
      `);
      if (!row) throw new NotFoundException(`Capture ${refs.captureId} not found.`);
    }
    if (refs.drawingId) {
      const [row] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM drawings WHERE id = ${refs.drawingId ?? null} AND project_id = ${projectId} AND company_id = ${companyId}
      `);
      if (!row) throw new NotFoundException(`Drawing ${refs.drawingId} not found.`);
    }
  }

  // ── View-state screenshot upload ────────────────────────────────────────
  // Mirrors bim.service.ts's getModelUploadUrl; a lightweight presigned
  // PUT URL, no DB row of its own. The resulting storageKey is passed
  // straight into create()'s screenshotStorageKey.
  async getScreenshotUploadUrl(companyId: string, projectId: string) {
    await assertProjectInCompany(this.db, companyId, projectId);
    const key = this.storage.generateKey(companyId, projectId, 'issues', `${Date.now()}.png`);
    const url = await this.storage.getUploadUrl(key, 'image/png', ISSUE_SCREENSHOT_MAX_SIZE);
    return { ...url, storageKey: key };
  }

  // ── Update ────────────────────────────────────────────────────────────────
  // Can no longer transition status to 'closed'; UpdateIssueDto rejects
  // that value entirely; closing only happens through close() below, which
  // enforces the creator-only rule this generic endpoint has no way to.
  async update(companyId: string, projectId: string, issueId: string, userId: string, dto: UpdateIssueDto) {
    const existing = await this.findOne(companyId, projectId, issueId);

    // A resolved or closed issue stays closed: it cannot be parked again or
    // handed to someone new (a new assignment would raise a fresh
    // action-required notification, and with it a fresh escalation).
    if (isClosedIssueStatus(existing.status)) {
      if (dto.status && dto.status !== existing.status) throw closedIssueError();
      if (dto.assignedTo && dto.assignedTo !== existing.assignedTo) throw closedIssueError();
    }

    // The workflow statuses are driven by what people actually do (opening, submitting, verifying), never picked
    // by hand. Only the two parking statuses below may still be set directly.
    if (dto.status && dto.status !== existing.status && !['waiting_for_information', 'void'].includes(dto.status)) {
      throw new BadRequestException({
        code: 'STATUS_IS_AUTOMATIC',
        message: 'Issue status changes automatically: it moves when the assignee opens the issue, submits the corrective action, or the creator verifies it.',
      });
    }

    if (dto.assignedTo) await this.assertAssigneeIsProjectMember(companyId, projectId, dto.assignedTo);

    await this.assertLinkedResourcesInProject(companyId, projectId, {
      buildingId: dto.buildingId, levelId: dto.levelId, locationId: dto.locationId, elementId: dto.elementId,
    });

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET
        title               = COALESCE(${dto.title ?? null}, title),
        description         = COALESCE(${dto.description ?? null}, description),
        priority            = COALESCE(${dto.priority ?? null}, priority),
        status              = COALESCE(${dto.status ?? null}, status),
        discipline          = COALESCE(${dto.discipline ?? null}, discipline),
        category            = COALESCE(${dto.category ?? null}, category),
        trade               = COALESCE(${dto.trade ?? null}, trade),
        building_id         = COALESCE(${dto.buildingId ?? null}::uuid, building_id),
        level_id            = COALESCE(${dto.levelId ?? null}::uuid, level_id),
        location_id         = COALESCE(${dto.locationId ?? null}::uuid, location_id),
        element_id          = CASE WHEN ${dto.elementId !== undefined} THEN ${dto.elementId ?? null}::uuid ELSE element_id END,
        assigned_to         = COALESCE(${dto.assignedTo ?? null}::uuid, assigned_to),
        responsible_company = COALESCE(${dto.responsibleCompany ?? null}, responsible_company),
        deadline            = COALESCE(${dto.deadline ?? null}::timestamptz, deadline),
        tags                = COALESCE(${dto.tags ? JSON.stringify(dto.tags) : null}::text[], tags),
        updated_at          = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // Log status change activity automatically
    if (dto.status && dto.status !== existing.status) {
      await this.addActivity(companyId, projectId, issueId, userId, {
        activityType: 'status_change',
        fromValue: existing.status as string,
        toValue: dto.status,
      });
      void this.webhooks.emitEvent(companyId, 'issue.status_changed', {
        issue: updated, fromStatus: existing.status, toStatus: dto.status,
      });
      if (ISSUE_FINAL_STATUSES.includes(dto.status as never)) {
        await this.closeOutPendingNotifications(companyId, issueId);
      }
    }

    // Every assignment change is part of the permanent history (who handed it to whom, and when).
    if (dto.assignedTo && dto.assignedTo !== existing.assignedTo) {
      await this.addActivity(companyId, projectId, issueId, userId, {
        activityType: 'assigned',
        fromValue: (existing.assignedTo as string | null) ?? undefined,
        toValue: dto.assignedTo,
      });
    }

    // Notify the new assignee on (re)assignment
    if (dto.assignedTo && dto.assignedTo !== existing.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'issue_assigned',
        title: `You were assigned to issue ${existing.issueNumber as string}: ${updated.title as string}`,
        resourceType: 'issue',
        resourceId: issueId,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(updated.priority as string | null),
        actionRequired: true,
      });
    }

    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Close ─────────────────────────────────────────────────────────────────
  // Deliberately its own endpoint, not reachable via update()'s DTO (which
  // rejects 'closed' outright; see UpdateIssueDto).
  //
  // F5: Evidence-Based Issue Close-Out. Closing is no longer "the creator
  // can always close their own issue": the brief specifically wants
  // evidence plus "an approver sign-off from a permitted role," so the
  // old creator-or-admin bypass (matching delete()'s own escape hatch) is
  // gone; only a permitted role (same weight-based threshold RolesGuard
  // applies for @Roles('company_admin','engineering_manager') elsewhere;
  // see isPermittedApprover() below) may close, and only once at least one
  // capture is attached as evidence. Still deliberately NOT gated by
  // @RequireProjectPermission at the controller; the role check happens
  // here, same place as before.
  async close(companyId: string, projectId: string, issueId: string, userId: string, userRole: string) {
    const existing = await this.findOne(companyId, projectId, issueId);
    if (existing.status === 'closed') return existing;

    if (!(await this.isPermittedApprover(companyId, userRole, projectId, userId))) {
      throw new ForbiddenException({
        code: 'NOT_PERMITTED_APPROVER',
        message: 'Closing an issue requires sign-off from a permitted role (an engineering manager or company admin).',
      });
    }

    const evidenceCaptureId = await this.getEvidenceCaptureId(companyId, issueId);
    if (!evidenceCaptureId) {
      throw new BadRequestException({
        code: 'EVIDENCE_REQUIRED',
        message: 'Closing an issue requires at least one photo or capture attached as evidence.',
      });
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET
        status     = 'closed',
        closed_at  = NOW(),
        closed_by  = ${userId}::uuid,
        updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // capture_id links this closure's audit row to the specific evidence
    // that justified it, not just "status changed to closed."
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'status_change',
      fromValue: existing.status as string,
      toValue: 'closed',
      captureId: evidenceCaptureId,
    });

    await this.closeOutPendingNotifications(companyId, issueId);
    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Delete ────────────────────────────────────────────────────────────────
  async delete(companyId: string, projectId: string, issueId: string, userId: string, userRole: string) {
    const issue = await this.findOne(companyId, projectId, issueId);
    // Only creator or admin can delete. Weight-based, not a hardcoded role
    // array: see the identical reasoning on isPermittedApprover below (F5)
    // — a literal ['company_admin','engineering_manager'] list silently
    // excluded super_admin and technical_director despite both outranking
    // engineering_manager everywhere else in this app.
    const weight = COMPANY_ROLE_WEIGHT[userRole as CompanyRole] ?? 0;
    if (issue.createdBy !== userId && weight < COMPANY_ROLE_WEIGHT.engineering_manager) {
      throw new ForbiddenException('Only the issue creator or an administrator can delete an issue.');
    }
    const result = await this.db.withTenant(companyId, async (sql) => {
      const deleted = await sql`DELETE FROM issues WHERE id = ${issueId} AND company_id = ${companyId}`;
      // Nobody's Saved items keeps a link to an issue that no longer exists.
      if (deleted.count > 0) await sql`DELETE FROM saved_items WHERE item_type = 'issue' AND item_id = ${issueId} AND company_id = ${companyId}`;
      return deleted;
    });
    if (result.count === 0) {
      throw new NotFoundException(`Issue ${issueId} not found.`);
    }
    await this.riskSync.remove(companyId, 'issue', issueId);
    return { message: `Issue ${issue.issueNumber as string} deleted.` };
  }

  // Loops the single-item delete() above so its creator-or-admin check
  // runs per issue; one the caller isn't allowed to delete (or that's
  // already gone) is skipped rather than failing the whole batch, same
  // "don't let one bad item block the rest" shape bulkClose() already has.
  async bulkDelete(companyId: string, projectId: string, issueIds: string[], userId: string, userRole: string) {
    let deleted = 0;
    let failed = 0;
    for (const id of issueIds) {
      try {
        await this.delete(companyId, projectId, id, userId, userRole);
        deleted++;
      } catch {
        failed++;
      }
    }
    return { deleted, failed };
  }

  // ── Activities ────────────────────────────────────────────────────────────
  async getActivities(companyId: string, projectId: string, issueId: string) {
    await this.assertIssueInProject(companyId, projectId, issueId);
    const activities = await this.db.withTenant(companyId, sql => sql`
      SELECT a.*, u.first_name || ' ' || u.last_name AS performed_by_name, u.avatar_url
      FROM issue_activities a
      JOIN users u ON u.id = a.performed_by
      WHERE a.issue_id = ${issueId} AND a.company_id = ${companyId}
      ORDER BY a.created_at ASC
    `);

    // attachment_url stores the raw storage key, not a usable link (see
    // addAttachment() below and the ticket 2b report): resolve it to a
    // presigned read URL under a *different* field (attachmentReadUrl),
    // same raw-key/resolved-url split as findOne()'s
    // screenshotStorageKey -> screenshotUrl, rather than overwriting
    // attachmentUrl in place (which would erase the raw key from the
    // response for no benefit). getReadUrl() only computes a local SigV4
    // signature via the AWS SDK presigner (no network or DB call) so
    // resolving one per activity in this loop is cheap, not an N+1 query.
    return Promise.all(activities.map(async (activity) => {
      if (!activity.attachmentUrl) return activity;
      return { ...activity, attachmentReadUrl: await this.storage.getReadUrl(activity.attachmentUrl as string) };
    }));
  }

  // Notifies the issue's current assignee on a plain comment (unless
  // they're the one commenting): mirrors update()'s existing
  // reassignment-notification pattern. Only 'comment' triggers this: the
  // other activity types (status_change, forward, etc.) already notify
  // through their own dedicated code paths where relevant.
  async addActivity(companyId: string, projectId: string, issueId: string, userId: string, dto: AddActivityDto) {
    await this.assertIssueInProject(companyId, projectId, issueId);
    const { activity, issue } = await this.db.withTenant(companyId, async (sql) => {
      const [activity] = await sql`
        INSERT INTO issue_activities (
          issue_id, company_id, activity_type, content,
          from_value, to_value, capture_id, performed_by
        ) VALUES (
          ${issueId}, ${companyId}, ${dto.activityType}, ${dto.content ?? null},
          ${dto.fromValue ?? null}, ${dto.toValue ?? null},
          ${dto.captureId ?? null}, ${userId}
        )
        RETURNING *
      `;
      // Update issue updated_at
      await sql`UPDATE issues SET updated_at = NOW() WHERE id = ${issueId} AND company_id = ${companyId}`;
      const [issue] = dto.activityType === 'comment'
        ? await sql`SELECT project_id, assigned_to, issue_number, title FROM issues WHERE id = ${issueId} AND company_id = ${companyId}`
        : [undefined];
      return { activity, issue };
    });

    if (dto.activityType === 'comment' && issue?.assignedTo && issue.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: issue.assignedTo as string,
        type: 'issue_comment',
        title: `New comment on issue ${(issue.issueNumber as string) ?? ''}: ${issue.title as string}`,
        body: dto.content,
        resourceType: 'issue',
        resourceId: issueId,
        projectId: issue.projectId as string,
        createdBy: userId,
        category: 'issue',
        priority: 'normal',
      });
    }

    return activity;
  }

  // F5: the same "permitted role" threshold @Roles('company_admin',
  // 'engineering_manager') resolves to via RolesGuard's weight comparison
  // (roles.guard.ts): close()/bulkClose() can't use that decorator
  // (close() is deliberately ungated at the controller so a plain
  // @Roles() check isn't available there), so this reimplements the same
  // weight-based logic rather than a hardcoded two-role array, which would
  // otherwise silently exclude super_admin/technical_director despite
  // both outranking engineering_manager everywhere else in this app.
  //
  // Also an OR with ProjectAuthorizationService's own check (manage_issues
  // grant, or the project's own project_lead): previously this method
  // only ever considered company role, so a project's own project_lead
  // with no company-wide engineering_manager+ title could not close an
  // issue on their own project, a real gap relative to how every other
  // project-permission-gated route in this app already treats project_lead.
  // Owner's org-category RBAC sprint: QAQC Team holds Approve/Close (A/X) on
  // the Issues/Snags matrix row; added here as one more OR branch,
  // alongside the two pre-existing ones (weight threshold, manage_issues
  // grant), never replacing either. engineering_manager is already covered
  // by the weight check above it (weight 70 == the threshold itself) and
  // also by OrgCategoryPermissionService's own unconditional bypass for
  // that category, so checking categoryCan() for it here would be
  // redundant, not wrong; included anyway for a single, complete,
  // self-contained permission check that doesn't depend on reading the
  // weight branch above it to understand who's covered.
  private async isPermittedApprover(companyId: string, userRole: string, projectId: string, userId: string): Promise<boolean> {
    const weight = COMPANY_ROLE_WEIGHT[userRole as CompanyRole] ?? 0;
    if (weight >= COMPANY_ROLE_WEIGHT.engineering_manager) return true;
    if (ISSUE_OPERATIONAL_CLOSE_ROLES.includes(userRole)) return true;
    if (categoryCan(getOrgCategory(userRole as CompanyRole), 'issues_snags', 'close')) return true;
    return this.projectAuth.hasProjectPermission(companyId, userRole, userId, projectId, 'manage_issues');
  }

  // F5: the capture that justifies closing this issue, for the closure's
  // own audit-trail row (issue_activities.capture_id): the primary
  // evidence photo if one was marked, else the most recently attached one.
  // Returns null when no evidence exists at all, which callers treat as
  // "closure not allowed."
  private async getEvidenceCaptureId(companyId: string, issueId: string): Promise<string | null> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT capture_id FROM issue_captures
      WHERE issue_id = ${issueId} AND company_id = ${companyId}
      ORDER BY is_primary DESC, created_at DESC
      LIMIT 1
    `);
    return (row?.captureId as string | undefined) ?? null;
  }

  // F5: the evidence photos attached to this issue, for the close-out UI to
  // display and to gate its own "Close" button client-side (the backend
  // enforces the real requirement in close()/forceStatus()/bulkClose();
  // this is purely for the UI to show the right thing, not a second source
  // of truth).
  async getEvidence(companyId: string, projectId: string, issueId: string) {
    await this.assertIssueInProject(companyId, projectId, issueId);
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT ic.id, ic.capture_id, ic.is_primary, ic.caption, ic.created_at,
             c.capture_type, c.captured_at, c.title, c.original_key,
             cr.storage_key AS thumbnail_key,
             u.first_name || ' ' || u.last_name AS added_by_name
      FROM issue_captures ic
      JOIN captures c ON c.id = ic.capture_id
      LEFT JOIN capture_renditions cr ON cr.capture_id = c.id AND cr.rendition_type = 'thumbnail_sm'
      JOIN users u ON u.id = ic.added_by
      WHERE ic.issue_id = ${issueId} AND ic.company_id = ${companyId}
      ORDER BY ic.is_primary DESC, ic.created_at DESC
    `);
    const keys = rows.flatMap(r => [r.thumbnailKey, r.originalKey].filter(Boolean)) as string[];
    const urlMap = await this.storage.resolveUrls(keys);
    return rows.map(r => ({
      ...r,
      thumbnailUrl: (r.thumbnailKey ? urlMap.get(r.thumbnailKey as string) : undefined) ?? urlMap.get(r.originalKey as string),
    }));
  }

  // ── Add evidence capture ──────────────────────────────────────────────────
  async addCapture(companyId: string, projectId: string, issueId: string, userId: string, captureId: string, isPrimary = false, caption?: string) {
    await this.assertIssueInProject(companyId, projectId, issueId);
    // The evidence capture must belong to this project too.
    await this.assertLinkedResourcesInProject(companyId, projectId, { captureId });
    const [link] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO issue_captures (issue_id, capture_id, company_id, is_primary, caption, added_by)
      VALUES (${issueId}, ${captureId}, ${companyId}, ${isPrimary}, ${caption ?? null}, ${userId})
      ON CONFLICT (issue_id, capture_id) DO UPDATE SET caption = ${caption ?? null}
      RETURNING *
    `);
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'capture_added',
      captureId,
      content: caption,
    });
    return link;
  }

  // ── Get issues for a BIM element ──────────────────────────────────────────
  async getByElement(companyId: string, elementId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT i.*, u.first_name || ' ' || u.last_name AS assigned_to_name
      FROM issues i
      LEFT JOIN users u ON u.id = i.assigned_to
      WHERE i.element_id = ${elementId} AND i.company_id = ${companyId}
        AND i.status NOT IN ('resolved', 'closed', 'void')
      ORDER BY CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, i.created_at DESC
    `);
  }

  // ── Resolve which project an issue belongs to, by id alone ─────────────────
  async lookupProjectForIssue(companyId: string, issueId: string) {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, project_id, issue_number FROM issues WHERE id = ${issueId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException(`Issue ${issueId} not found.`);
    return row;
  }

  // ── Dashboard summary ─────────────────────────────────────────────────────
  async getSummary(companyId: string, projectId: string): Promise<IssueSummary> {
    const [summary] = await this.db.withTenant(companyId, sql => sql<IssueSummary[]>`
      SELECT
        COUNT(*)                                                               AS total,
        COUNT(*) FILTER (WHERE status = 'open')                               AS open,
        -- Everything not yet resolved, closed or void: the Issues list's "Open" view.
        COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed','void'))    AS active,
        COUNT(*) FILTER (WHERE status IN ('assigned','in_progress','under_review','pending_verification','waiting_for_information','reopened')) AS in_progress,
        COUNT(*) FILTER (WHERE status = 'resolved')                           AS resolved,
        COUNT(*) FILTER (WHERE status = 'closed')                             AS closed,
        COUNT(*) FILTER (WHERE priority = 'critical' AND status NOT IN ('resolved','closed','void')) AS critical,
        -- A date-only (midnight UTC) deadline is due at the end of that day.
        COUNT(*) FILTER (WHERE (CASE WHEN deadline = date_trunc('day', deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE deadline END) < NOW() AND status NOT IN ('resolved','closed','void')) AS overdue,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')       AS created_this_week,
        COUNT(*) FILTER (WHERE closed_at  >= NOW() - INTERVAL '7 days')       AS closed_this_week
      FROM issues
      WHERE project_id = ${projectId} AND company_id = ${companyId}
    `);
    return summary;
  }

  // ── Reports KPI breakdown ────────────────────────────────────────────────
  // Sibling to getSummary() above; deliberately not folded into it, since
  // other pages already depend on getSummary()'s exact current shape. One
  // GROUP BY query, folded in JS into three Record<string, number> maps
  // (status/priority/discipline), for the Reports feature's KPI dashboard
  // and PDF export (reports.service.ts).
  async getKpiBreakdown(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT status, priority, discipline, COUNT(*) AS count
      FROM issues
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      GROUP BY status, priority, discipline
    `);

    const byStatus: Record<string, number> = {};
    const byPriority: Record<string, number> = {};
    const byDiscipline: Record<string, number> = {};
    for (const row of rows) {
      const count = Number(row.count);
      const status = row.status as string;
      const priority = row.priority as string;
      const discipline = (row.discipline as string | null) ?? 'other';
      byStatus[status] = (byStatus[status] ?? 0) + count;
      byPriority[priority] = (byPriority[priority] ?? 0) + count;
      byDiscipline[discipline] = (byDiscipline[discipline] ?? 0) + count;
    }
    return { byStatus, byPriority, byDiscipline };
  }

  // Manager dashboard: status and priority counts plus each person's figures,
  // over every issue in the project. Computed here rather than in the browser
  // from one page of the list, which only ever held the latest 100 issues.
  async getDashboard(companyId: string, projectId: string): Promise<IssueDashboard> {
    const { byStatus, byPriority } = await this.getKpiBreakdown(companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql<{
      userId: string; name: string | null; raised: string; open: string; inProgress: string;
      resolved: string; closed: string; overdue: string; avgCloseDays: string | null;
    }[]>`
      WITH people AS (
        SELECT created_by AS user_id FROM issues
          WHERE project_id = ${projectId} AND company_id = ${companyId} AND created_by IS NOT NULL
        UNION
        SELECT assigned_to FROM issues
          WHERE project_id = ${projectId} AND company_id = ${companyId} AND assigned_to IS NOT NULL
      )
      SELECT
        p.user_id,
        NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = ${projectId} AND i.company_id = ${companyId} AND i.created_by = p.user_id) AS raised,
        COUNT(a.id) FILTER (WHERE a.status = 'open') AS open,
        COUNT(a.id) FILTER (WHERE a.status IN ('in_progress', 'assigned')) AS in_progress,
        COUNT(a.id) FILTER (WHERE a.status = 'resolved') AS resolved,
        COUNT(a.id) FILTER (WHERE a.status = 'closed') AS closed,
        -- A date-only (midnight UTC) deadline is due at the end of that day, as in getSummary().
        COUNT(a.id) FILTER (WHERE a.status NOT IN ('resolved','closed','void')
          AND (CASE WHEN a.deadline = date_trunc('day', a.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                    THEN a.deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE a.deadline END) < NOW()) AS overdue,
        AVG(EXTRACT(EPOCH FROM (a.closed_at - a.created_at)) / 86400.0)
          FILTER (WHERE a.status = 'closed' AND a.closed_at IS NOT NULL) AS avg_close_days
      FROM people p
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN issues a ON a.assigned_to = p.user_id AND a.project_id = ${projectId} AND a.company_id = ${companyId}
      GROUP BY p.user_id, u.first_name, u.last_name
    `);
    const people: IssueDashboardPerson[] = rows.map((r) => ({
      userId: r.userId,
      name: r.name ?? 'Unknown',
      raised: Number(r.raised),
      open: Number(r.open),
      inProgress: Number(r.inProgress),
      resolved: Number(r.resolved),
      closed: Number(r.closed),
      overdue: Number(r.overdue),
      avgCloseDays: r.avgCloseDays === null ? null : Number(r.avgCloseDays),
    }));
    people.sort((a, b) => b.raised + b.open + b.inProgress - (a.raised + a.open + a.inProgress));
    return { byStatus, byPriority, people };
  }

  // Mirrors findAll()'s join pattern (assigned_to_name via u_assignee);
  // used by the Reports KPI dashboard/PDF for its "currently open" table,
  // not a general-purpose list endpoint, hence the flat limit + no pagination.
  async getOpenList(companyId: string, projectId: string, limit = 50) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT
        i.id, i.issue_number, i.title, i.status, i.priority, i.discipline, i.deadline,
        u_assignee.first_name || ' ' || u_assignee.last_name AS assigned_to_name
      FROM issues i
      LEFT JOIN users u_assignee ON u_assignee.id = i.assigned_to
      WHERE i.project_id = ${projectId} AND i.company_id = ${companyId}
        AND i.status NOT IN ('resolved', 'closed', 'void')
      ORDER BY
        CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        i.created_at DESC
      LIMIT ${limit}
    `);
  }

  // ══════════════════════════════════════════════════════════════════════
  // Ticket 2b: workflow actions
  // ══════════════════════════════════════════════════════════════════════

  // ── Forward ─────────────────────────────────────────────────────────────
  // Reassigns the issue to another user and logs a 'forward' activity.
  // Mirrors update()'s existing reassignment-notification behavior for
  // consistency, since this is functionally a targeted reassignment.
  // Restricted to the issue's current assignee; the one person actually
  // doing the work is the one who gets to hand it off. If the issue is
  // still unassigned there's no current assignee to check against, so the
  // creator may forward it instead (functionally an initial assignment).
  // Admins keep the same "creator or admin" escape hatch close()/delete()
  // already use.
  async forward(companyId: string, projectId: string, issueId: string, userId: string, userRole: string, dto: ForwardIssueDto) {
    const existing = await this.findOne(companyId, projectId, issueId);
    const isCurrentAssignee = existing.assignedTo === userId;
    const isCreator = existing.createdBy === userId;
    if (!isCurrentAssignee && !isCreator && !(await this.isPermittedApprover(companyId, userRole, projectId, userId))) {
      throw new ForbiddenException({
        code: 'NOT_ISSUE_ASSIGNEE',
        message: 'Only the current assignee, the issue creator or an authorised engineer can forward this issue.',
      });
    }
    if (ISSUE_FINAL_STATUSES.includes(existing.status as never) || existing.status === 'pending_verification') {
      throw new BadRequestException({
        code: 'ISSUE_NOT_FORWARDABLE',
        message: existing.status === 'pending_verification'
          ? 'This issue is waiting for the creator to verify it. It can be forwarded again if it is reopened.'
          : 'A finished issue cannot be forwarded.',
      });
    }
    if (existing.assignedTo === dto.toUserId) {
      throw new BadRequestException({ code: 'ALREADY_ASSIGNED', message: 'The issue is already assigned to that person.' });
    }

    await this.assertAssigneeIsProjectMember(companyId, projectId, dto.toUserId);

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET assigned_to = ${dto.toUserId}::uuid, updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'forward',
      fromValue: (existing.assignedTo as string | null) ?? undefined,
      toValue: dto.toUserId,
      content: dto.comment,
    });

    if (dto.toUserId !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.toUserId,
        type: 'issue_assigned',
        title: `Issue ${existing.issueNumber as string} was forwarded to you: ${existing.title as string}`,
        resourceType: 'issue',
        resourceId: issueId,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(existing.priority as string | null),
        actionRequired: true,
      });
    }

    return updated;
  }

  // ── Automatic UNDER REVIEW ───────────────────────────────────────────────
  // Called when someone opens the issue DETAIL (never from a list). Only the current assignee triggers it, and the
  // single conditional UPDATE means a refresh, a second tab or a re-open can never log the transition twice.
  async markOpenedByAssignee(companyId: string, projectId: string, issueId: string, viewerId: string): Promise<boolean> {
    // The audit trail needs the status the issue actually left (open, assigned or reopened),
    // so it is read in the same statement, under the row lock the UPDATE takes.
    const fromStatus = await this.db.withTenant(companyId, async (sql) => {
      const [row] = await sql`
        WITH prev AS (
          SELECT id, status FROM issues
          WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
            AND assigned_to = ${viewerId}::uuid
            AND status IN ('open', 'assigned', 'reopened')
          FOR UPDATE
        )
        UPDATE issues i SET status = 'under_review', updated_at = NOW()
        FROM prev WHERE i.id = prev.id
        RETURNING prev.status AS from_status
      `;
      return row ? (row.fromStatus as string) : null;
    });
    if (!fromStatus) return false;
    // A reopened issue has been opened before; only the first open is recorded as such.
    if (fromStatus !== 'reopened') {
      await this.addActivity(companyId, projectId, issueId, viewerId, { activityType: 'first_opened' });
    }
    await this.addActivity(companyId, projectId, issueId, viewerId, {
      activityType: 'status_change', fromValue: fromStatus, toValue: 'under_review',
      content: 'Moved to Under Review automatically when the assignee opened the issue.',
    });
    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return true;
  }

  // What the viewer may do right now. The same rules the endpoints below enforce, so the screen can hide
  // every button the API would refuse.
  async getViewerActions(companyId: string, projectId: string, issue: { status: string; assignedTo?: unknown; createdBy?: unknown }, userId: string, userRole: string): Promise<IssueViewerActions> {
    const isAssignee = issue.assignedTo === userId;
    const isCreator = issue.createdBy === userId;
    const finished = ISSUE_FINAL_STATUSES.includes(issue.status as never);
    const approver = await this.isPermittedApprover(companyId, userRole, projectId, userId);
    const workable = !finished && issue.status !== 'pending_verification' && issue.status !== 'void';
    return {
      isAssignee, isCreator,
      canSubmit: workable && (isAssignee || approver),
      canVerify: isCreator && issue.status === 'pending_verification',
      canForward: workable && (isAssignee || isCreator || approver),
      canClose: !finished && approver,
    };
  }

  // ── Submit corrective action ─────────────────────────────────────────────
  // The responsible engineer describes what was done; the issue then waits for its creator to verify.
  async submitCorrectiveAction(companyId: string, projectId: string, issueId: string, userId: string, userRole: string, dto: { action: string; comment?: string }) {
    const existing = await this.findOne(companyId, projectId, issueId, userId);
    const actions = await this.getViewerActions(companyId, projectId, existing as never, userId, userRole);
    if (!actions.canSubmit) {
      throw new ForbiddenException({
        code: 'NOT_ALLOWED_TO_SUBMIT',
        message: 'Only the person this issue is assigned to (or an authorised engineer) can submit the corrective action.',
      });
    }
    const text = (dto.action ?? '').trim();
    if (text.length < 5) {
      throw new BadRequestException({ code: 'CORRECTIVE_ACTION_REQUIRED', message: 'Describe the corrective action that was taken.' });
    }
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET status = 'pending_verification', updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'corrective_action', content: dto.comment?.trim() ? `${text}\n\n${dto.comment.trim()}` : text,
    });
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'status_change', fromValue: existing.status as string, toValue: 'pending_verification',
    });
    if (existing.createdBy && existing.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: existing.createdBy as string,
        type: 'issue_pending_verification',
        title: `Corrective action submitted on ${existing.issueNumber as string}: please verify`,
        body: text,
        resourceType: 'issue', resourceId: issueId, projectId, createdBy: userId,
        category: 'issue', priority: toNotificationPriority(existing.priority as string | null), actionRequired: true,
      });
    }
    void this.webhooks.emitEvent(companyId, 'issue.status_changed', { issue: updated, fromStatus: existing.status, toStatus: 'pending_verification' });
    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Verify: RESOLVED or REOPEN ───────────────────────────────────────────
  // Strictly the original creator. No role, however senior, can resolve someone else's issue.
  async verify(companyId: string, projectId: string, issueId: string, userId: string, dto: { decision: 'resolve' | 'reopen'; comment?: string }) {
    const existing = await this.findOne(companyId, projectId, issueId, userId);
    if (existing.createdBy !== userId) {
      throw new ForbiddenException({
        code: 'ONLY_CREATOR_CAN_RESOLVE',
        message: 'Only the person who opened this issue can verify it and mark it RESOLVED or reopen it.',
      });
    }
    if (existing.status !== 'pending_verification') {
      throw new BadRequestException({ code: 'NOT_PENDING_VERIFICATION', message: 'This issue is not waiting for verification.' });
    }
    const comment = (dto.comment ?? '').trim();
    const resolving = dto.decision === 'resolve';
    if (!resolving && comment.length < 5) {
      throw new BadRequestException({ code: 'REJECTION_COMMENT_REQUIRED', message: 'Say why the corrective action was not accepted.' });
    }
    const next = resolving ? 'resolved' : 'reopened';
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET
        status     = ${next},
        closed_at  = CASE WHEN ${resolving} THEN NOW() ELSE NULL END,
        closed_by  = CASE WHEN ${resolving} THEN ${userId}::uuid ELSE NULL END,
        updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId} AND status = 'pending_verification'
      RETURNING *
    `);
    if (!updated) throw new BadRequestException({ code: 'NOT_PENDING_VERIFICATION', message: 'This issue is no longer waiting for verification.' });
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: resolving ? 'verified_resolved' : 'verification_rejected', content: comment || undefined,
    });
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: resolving ? 'status_change' : 'reopened', fromValue: 'pending_verification', toValue: next,
    });
    if (existing.assignedTo && existing.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: existing.assignedTo as string,
        type: resolving ? 'issue_resolved' : 'issue_reopened',
        title: resolving
          ? `Issue ${existing.issueNumber as string} was verified and RESOLVED`
          : `Issue ${existing.issueNumber as string} was reopened: corrective action not accepted`,
        body: comment || undefined,
        resourceType: 'issue', resourceId: issueId, projectId, createdBy: userId,
        category: 'issue', priority: resolving ? 'normal' : toNotificationPriority(existing.priority as string | null), actionRequired: !resolving,
      });
    }
    if (resolving) await this.closeOutPendingNotifications(companyId, issueId);
    void this.webhooks.emitEvent(companyId, 'issue.status_changed', { issue: updated, fromStatus: 'pending_verification', toStatus: next });
    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Admin force-status ─────────────────────────────────────────────────
  // Bypasses the normal update() path entirely; there is no transition
  // validation to bypass today (update() unconditionally COALESCEs status),
  // but this is still a distinct, @Roles-gated path so it logs a dedicated
  // 'status_force' activity instead of 'status_change', per the reference
  // tracker's audit trail.
  async forceStatus(companyId: string, projectId: string, issueId: string, userId: string, dto: ForceStatusDto) {
    const existing = await this.findOne(companyId, projectId, issueId);
    if (dto.status === 'resolved' && existing.createdBy !== userId) {
      throw new ForbiddenException({
        code: 'ONLY_CREATOR_CAN_RESOLVE',
        message: 'Only the person who opened this issue can mark it RESOLVED, even as an administrator.',
      });
    }
    // Even the administrator override cannot bring a resolved or closed
    // issue back to an open status (moving between finished statuses, e.g.
    // resolved to closed, is still allowed).
    if (isClosedIssueStatus(existing.status) && !ISSUE_FINAL_STATUSES.includes(dto.status as never)) {
      throw closedIssueError();
    }
    const isClosing = dto.status === 'closed' && existing.status !== 'closed';

    // F5: the force-status path is already @Roles-gated to the same
    // permitted-approver set close() requires, but it had no evidence
    // check at all; "closing an issue requires... evidence" applies
    // here too, there's no force-path exception for it in the brief.
    let evidenceCaptureId: string | null = null;
    if (isClosing) {
      evidenceCaptureId = await this.getEvidenceCaptureId(companyId, issueId);
      if (!evidenceCaptureId) {
        throw new BadRequestException({
          code: 'EVIDENCE_REQUIRED',
          message: 'Closing an issue requires at least one photo or capture attached as evidence.',
        });
      }
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE issues SET
        status     = ${dto.status},
        closed_at  = CASE WHEN ${isClosing} THEN NOW() ELSE closed_at END,
        closed_by  = CASE WHEN ${isClosing} THEN ${userId}::uuid ELSE closed_by END,
        updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'status_force',
      fromValue: existing.status as string,
      toValue: dto.status,
      captureId: evidenceCaptureId ?? undefined,
    });

    if (dto.status !== existing.status) {
      void this.webhooks.emitEvent(companyId, 'issue.status_changed', {
        issue: updated, fromStatus: existing.status, toStatus: dto.status,
      });
    }
    if (ISSUE_FINAL_STATUSES.includes(dto.status as never)) {
      await this.closeOutPendingNotifications(companyId, issueId);
    }

    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Bulk close ──────────────────────────────────────────────────────────
  // Scoped to (project_id, company_id) like every other issues query here,
  // and additionally uses withTenant() so RLS enforces the company
  // boundary at the DB level too; an issueId belonging to another
  // company/project simply won't match and is silently skipped, same as
  // findOne()'s tenant scoping elsewhere in this file. Wrapped in
  // withTenant()'s transaction so the status updates and their activity
  // log entries succeed or fail together.
  //
  // F5: same permitted-role-and-evidence rule as the single-issue close();
  // the old creator-only bypass is gone, and an issue with no evidence
  // attached is treated the same as one the caller isn't allowed to touch:
  // silently skipped (reported back via `skipped`) rather than failing the
  // whole batch, same "don't let one bad item block the rest" shape this
  // method already had.
  async bulkClose(companyId: string, projectId: string, userId: string, userRole: string, dto: BulkCloseIssuesDto) {
    const isAdmin = await this.isPermittedApprover(companyId, userRole, projectId, userId);
    const result = await this.db.withTenant(companyId, async (sql) => {
      const targets = await sql`
        SELECT i.id, i.status, i.issue_number,
          (SELECT ic.capture_id FROM issue_captures ic WHERE ic.issue_id = i.id AND ic.company_id = ${companyId}
           ORDER BY ic.is_primary DESC, ic.created_at DESC LIMIT 1) AS evidence_capture_id
        FROM issues i
        WHERE i.id = ANY(${dto.issueIds}::uuid[])
          AND i.project_id = ${projectId} AND i.company_id = ${companyId}
          AND i.status <> 'closed'
          AND ${isAdmin}
      `;
      const withEvidence = targets.filter(t => t.evidenceCaptureId);
      if (withEvidence.length === 0) return { closed: 0, issueIds: [], skipped: dto.issueIds.length };

      const ids = withEvidence.map(t => t.id as string);
      await sql`
        UPDATE issues SET status = 'closed', closed_at = NOW(), closed_by = ${userId}::uuid, updated_at = NOW()
        WHERE id = ANY(${ids}::uuid[])
      `;

      // Reuses 'status_change' (the same activity type the single-issue
      // close() path logs) rather than inventing a new one. capture_id
      // links each closure to the evidence that justified it, same as
      // close()'s own activity row.
      for (const target of withEvidence) {
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, from_value, to_value, capture_id, performed_by)
          VALUES (${target.id}, ${companyId}, 'status_change', ${target.status}, 'closed', ${target.evidenceCaptureId}, ${userId})
        `;
      }

      return { closed: withEvidence.length, issueIds: ids, skipped: dto.issueIds.length - withEvidence.length };
    });

    // Recalculated one at a time, after (not inside) the transaction above
    // commits; recalculateForEntity() opens its own withTenant transaction
    // internally, which would otherwise read this batch's rows before they
    // were actually committed (Postgres transaction isolation: an
    // in-progress transaction's writes are invisible to a second, separate
    // connection/transaction until it commits).
    for (const issueId of result.issueIds) {
      await this.closeOutPendingNotifications(companyId, issueId);
      await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    }
    return result;
  }

  // ── Reminders ───────────────────────────────────────────────────────────
  // Broadcasts to every open (non-closed/void) issue in the project. One
  // issue_reminders row per affected issue (so the log shows exactly what
  // was sent and to whom; sent_to is that issue's current assignee,
  // which may be null for unassigned issues), plus a 'reminder' activity
  // on each.
  async broadcastReminder(companyId: string, projectId: string, userId: string, dto: BroadcastReminderDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const openIssues = await sql`
        SELECT id, assigned_to FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND status NOT IN ('resolved', 'closed', 'void')
      `;

      for (const issue of openIssues) {
        await sql`
          INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, sent_at)
          VALUES (${companyId}, ${projectId}, ${issue.id}, ${userId}, ${issue.assignedTo ?? null}, ${dto.message}, NOW())
        `;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'reminder', ${dto.message}, ${userId})
        `;
      }

      return { remindersSent: openIssues.length };
    });
  }

  // Same pattern as broadcastReminder(), scoped to one user's open issues.
  async userReminder(companyId: string, projectId: string, userId: string, dto: UserReminderDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const userIssues = await sql`
        SELECT id FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND assigned_to = ${dto.userId}::uuid
          AND status NOT IN ('resolved', 'closed', 'void')
      `;

      for (const issue of userIssues) {
        await sql`
          INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, sent_at)
          VALUES (${companyId}, ${projectId}, ${issue.id}, ${userId}, ${dto.userId}::uuid, ${dto.message}, NOW())
        `;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'reminder', ${dto.message}, ${userId})
        `;
      }

      return { remindersSent: userIssues.length };
    });
  }

  // One-click "Warn" from the dashboard's per-user KPI row; unlike the
  // scheduled IssueWarningService (which has no real actor and falls back to
  // attributing to the issue's own creator), this always has a real manager
  // triggering it, so performed_by is that manager's own id, not a workaround.
  // Scoped to overdue issues specifically, not all open ones; matches what
  // the KPI row's "overdue" count is actually about.
  async warnUser(companyId: string, projectId: string, performedBy: string, dto: WarnUserDto) {
    return this.db.withTenant(companyId, async (sql) => {
      const overdueIssues = await sql`
        SELECT id, deadline FROM issues
        WHERE project_id = ${projectId} AND company_id = ${companyId}
          AND assigned_to = ${dto.userId}::uuid
          AND status NOT IN ('resolved', 'closed', 'void')
          AND deadline IS NOT NULL
          AND (CASE WHEN deadline = date_trunc('day', deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE deadline END) < NOW()
      `;

      for (const issue of overdueIssues) {
        const overdueDays = Math.max(0, Math.floor((Date.now() - new Date(issue.deadline as string).getTime()) / (1000 * 60 * 60 * 24)));
        const message = overdueDays >= 1
          ? `Manual warning: issue is overdue by ${overdueDays} day(s).`
          : `Manual warning: issue is past its deadline.`;
        await sql`
          INSERT INTO issue_activities (issue_id, company_id, activity_type, content, performed_by)
          VALUES (${issue.id}, ${companyId}, 'manual_warning', ${message}, ${performedBy})
        `;
      }

      return { warned: overdueIssues.length };
    });
  }

  async listReminders(companyId: string, projectId: string, query: PaginationQuery) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT
        r.*,
        u_sender.first_name || ' ' || u_sender.last_name    AS sent_by_name,
        u_recipient.first_name || ' ' || u_recipient.last_name AS sent_to_name,
        i.issue_number, i.title AS issue_title,
        COUNT(*) OVER() AS full_count
      FROM issue_reminders r
      LEFT JOIN users u_sender    ON u_sender.id    = r.sent_by
      LEFT JOIN users u_recipient ON u_recipient.id = r.sent_to
      LEFT JOIN issues i          ON i.id           = r.issue_id
      WHERE r.project_id = ${projectId} AND r.company_id = ${companyId}
      ORDER BY r.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  // ── Attachments ─────────────────────────────────────────────────────────
  // Step 1 of the presigned-PUT pattern (see documents.service.ts /
  // captures.service.ts for the reference shape): validate extension +
  // declared size, then hand back a presigned PUT URL. The client uploads
  // directly to storage; our API never sees the file bytes.
  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: IssueAttachmentUploadUrlDto) {
    await assertProjectInCompany(this.db, companyId, projectId);

    const ext = dto.filename.split('.').pop()?.toLowerCase() ?? '';
    if (!ISSUE_ATTACHMENT_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `File type ".${ext}" is not supported. Allowed: ${[...ISSUE_ATTACHMENT_ALLOWED_EXTENSIONS].join(', ')}.`,
      );
    }
    if (dto.sizeBytes > ISSUE_ATTACHMENT_MAX_SIZE) {
      throw new BadRequestException(
        `File too large (${(dto.sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${ISSUE_ATTACHMENT_MAX_SIZE / 1024 / 1024} MB.`,
      );
    }

    const key = this.storage.generateKey(companyId, projectId, 'issues', dto.filename);
    const { uploadUrl } = await this.storage.getUploadUrl(key, 'application/octet-stream', dto.sizeBytes);
    return { uploadUrl, storageKey: key };
  }

  // Step 2: client already PUT the bytes to `storageKey` from step 1;
  // this registers it as a new issue_activities row. attachment_url
  // stores the storage key (not a raw presigned URL, which would expire);
  // same pattern as documents.storageKey / issues.screenshotStorageKey,
  // resolved to a live presigned URL by the caller/read path when needed.
  async addAttachment(companyId: string, projectId: string, issueId: string, userId: string, dto: AddIssueAttachmentDto) {
    // The issue must belong to this project.
    await this.assertIssueInProject(companyId, projectId, issueId);

    // Real post-upload size enforcement: the client-declared dto.sizeBytes
    // was only ever checked against the limit at upload-url time; it is not
    // trusted for persistence here.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['issues']);
    const actualSizeBytes = await verifyUploadedSize(this.storage, dto.storageKey, ISSUE_ATTACHMENT_MAX_SIZE, { noun: 'file', before: 'adding the attachment', limitFor: 'an attachment' });

    return this.db.withTenant(companyId, async (sql) => {
      const [activity] = await sql`
        INSERT INTO issue_activities (
          issue_id, company_id, activity_type, content,
          attachment_url, attachment_name, attachment_size_bytes, performed_by
        ) VALUES (
          ${issueId}, ${companyId}, 'comment', ${dto.comment ?? `Attached file: ${dto.filename}`},
          ${dto.storageKey}, ${dto.filename}, ${actualSizeBytes}, ${userId}
        )
        RETURNING *
      `;
      await sql`UPDATE issues SET updated_at = NOW() WHERE id = ${issueId} AND company_id = ${companyId}`;
      return activity;
    });
  }

  // ══════════════════════════════════════════════════════════════════════
  // Scheduled reminders: a specific future date/time for one issue,
  // targeting its current assignee. Distinct from broadcastReminder()/
  // userReminder() above (admin-only, immediate, all-of-a-user's-issues);
  // open to anyone who can view the issue (no @RequireProjectPermission or
  // @Roles gate), same baseline as forward()/addActivity() already have.
  // ══════════════════════════════════════════════════════════════════════

  async scheduleReminder(companyId: string, projectId: string, issueId: string, userId: string, dto: ScheduleIssueReminderDto) {
    const issue = await this.findOne(companyId, projectId, issueId);
    if (ISSUE_FINAL_STATUSES.includes(issue.status as never)) {
      throw new BadRequestException({ code: 'ISSUE_FINISHED', message: 'This issue is finished, so there is nothing to remind anyone about.' });
    }
    if (!issue.assignedTo) {
      throw new BadRequestException('This issue has no assignee yet -- assign it to someone before scheduling a reminder.');
    }
    const scheduledFor = new Date(dto.scheduledFor);
    if (Number.isNaN(scheduledFor.getTime()) || scheduledFor.getTime() <= Date.now()) {
      throw new BadRequestException('scheduledFor must be a valid date/time in the future.');
    }

    const [reminder] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, scheduled_for)
      VALUES (${companyId}, ${projectId}, ${issueId}, ${userId}, ${issue.assignedTo}::uuid, ${dto.message}, ${scheduledFor.toISOString()})
      RETURNING *
    `);
    return reminder;
  }

  // Pending == scheduled but not yet fired (sent_at IS NULL): fired ones
  // already show up in the issue's own Activity feed as a 'reminder' entry,
  // so there's no need to surface them here too.
  async listPendingReminders(companyId: string, projectId: string, issueId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT r.id, r.message, r.scheduled_for, r.sent_to, u.first_name || ' ' || u.last_name AS sent_to_name
      FROM issue_reminders r
      LEFT JOIN users u ON u.id = r.sent_to
      WHERE r.issue_id = ${issueId} AND r.project_id = ${projectId} AND r.company_id = ${companyId}
        AND r.scheduled_for IS NOT NULL AND r.sent_at IS NULL
      ORDER BY r.scheduled_for ASC
    `);
  }

  async cancelScheduledReminder(companyId: string, projectId: string, issueId: string, reminderId: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM issue_reminders
      WHERE id = ${reminderId} AND issue_id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
        AND sent_at IS NULL
    `);
    if (result.count === 0) throw new NotFoundException('No pending scheduled reminder found with that id.');
    return { message: 'Scheduled reminder cancelled.' };
  }

}