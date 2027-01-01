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
import type { IssueAttachmentUploadUrlDto } from './dto/issue-attachment-upload-url.dto';
import type { AddIssueAttachmentDto } from './dto/add-issue-attachment.dto';
import { checkStorageQuota } from '../subscription/storage-quota';
import {
  COMPANY_ROLE_WEIGHT, ISSUE_EVIDENCE_EXTENSIONS, ISSUE_FILE_EXTENSIONS, issueFileMaxBytes, getOrgCategory, categoryCan, ISSUE_OPERATIONAL_CLOSE_ROLES, isFinalIssueStatus,
  type IssueListQuery, type CompanyRole, type IssueViewerActions, type IssueListItem,
  type Issue, type IssueDetailItem,
} from '@engineeringos/types';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { errorMessage } from '../../common/exceptions/error-message';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { isProjectSubcontractor } from '../../common/authorization/project-subcontractor';
import { presignAttachmentUpload } from '../storage/presign-attachment-upload';
import { markIssueEvidence } from '../captures/evidence-origin';
import { issueOverdue } from './issue-overdue.sql';
import { pageWindow } from '../../database/page-window';
import type { TransactionSql } from 'postgres';
import { nextRecordSequence } from '../../common/record-numbering/next-record-sequence';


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

const evidenceRequired = () => new BadRequestException({
  code: 'EVIDENCE_REQUIRED',
  message: 'Closing an issue requires at least one photo, video or scanned document attached to it.',
});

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
  // Older rows may carry type-based numbers ({projectCode}-{typeCode}-{0001});
  // they are never renumbered. Runs inside create()'s INSERT transaction: the
  // sequence lock is held until the INSERT commits.
  private async generateIssueNumber(sql: TransactionSql, companyId: string, projectId: string, discipline: string): Promise<string> {
    const [proj] = await sql`SELECT code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
    const prefix = (proj?.code as string ?? 'PRJ').toUpperCase();
    // The issue_discipline_enum values (MEP, ARC, STR, CIV, ELE, INFRA,
    // LANDSCAPE, OTHER) are already short codes; used directly, no
    // separate code-lookup table needed.
    const disciplineCode = discipline.toUpperCase();
    const seq = String(await nextRecordSequence(sql, { kind: 'issue', companyId, projectId, discipline })).padStart(4, '0');
    return `${prefix}-${disciplineCode}-${seq}`;
  }

  // An issue may only be assigned to someone who can see the project; otherwise
  // holding manage_issues would let a caller hand work to a person with no access,
  // and "assign to a subcontractor" would stop being an access boundary.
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

    const { issueNumber, issue } = await this.db.withTenant(companyId, async (sql) => {
      const issueNumber = await this.generateIssueNumber(sql, companyId, projectId, dto.discipline);
      const [issue] = await sql<Issue[]>`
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
        ${dto.tags ?? []}, ${userId},
        ${dto.modelId ?? null}, ${dto.cameraPosX ?? null}, ${dto.cameraPosY ?? null}, ${dto.cameraPosZ ?? null},
        ${dto.cameraTargetX ?? null}, ${dto.cameraTargetY ?? null}, ${dto.cameraTargetZ ?? null},
        ${dto.screenshotStorageKey ?? null}
      )
      RETURNING *`;
      return { issueNumber, issue };
    });

    // Log creation activity
    await this.addActivity(companyId, projectId, issue.id, userId, {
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
        resourceId: issue.id,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(issue.priority),
        actionRequired: true,
      });
    }

    // Make the issue searchable via AI search/assistant. Fire-and-forget;
    // never blocks or fails the create response if the AI service is down.
    this.aiClient.ingestIssue({
      id: issue.id,
      companyId,
      projectId,
      title: issue.title,
      issueNumber: issue.issueNumber ?? issueNumber,
      description: issue.description,
      issueType: issue.issueType,
      priority: issue.priority,
      status: issue.status,
      discipline: issue.discipline,
    });

    await this.riskSync.recalc(companyId, projectId, 'issue', issue.id);
    return issue;
  }

  // ── List ──────────────────────────────────────────────────────────────────
  // Subcontractor isolation: a subcontractor member only ever sees the issues
  // they raised.
  async findAll(companyId: string, projectId: string, query: IssueListQuery, viewerId?: string) {
    const { page, perPage, offset } = pageWindow(query);
    const isolateToViewer = await isProjectSubcontractor(this.db, companyId, projectId, viewerId);

    // The flags reach here as real booleans: the controller reads them with
    // @ListQuery('overdue', 'myIssues', 'openOnly'). That matters, because a
    // JS string bound with `::boolean` in postgres.js comes back false for
    // every input. `=== true` keeps any other caller from reintroducing it.
    // openOnly is the Issues list's default "Open" view (user test 19 Dec 2026).
    const overdue = query.overdue === true;
    const myIssues = query.myIssues === true;
    const openOnly = query.openOnly === true;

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
        AND (${query.buildingId ?? null}::uuid IS NULL OR i.building_id = ${query.buildingId ?? null}::uuid)
        AND (${query.levelId ?? null}::uuid IS NULL OR i.level_id = ${query.levelId ?? null}::uuid)
        AND (${query.elementId ?? null}::uuid IS NULL OR i.element_id = ${query.elementId ?? null}::uuid)
        AND (${query.dateFrom ?? null}::timestamptz IS NULL OR i.created_at >= ${query.dateFrom ?? null}::timestamptz)
        AND (${query.dateTo ?? null}::timestamptz IS NULL OR i.created_at <= ${query.dateTo ?? null}::timestamptz)
        AND (NOT ${overdue} OR ${issueOverdue(sql)})
        AND (NOT ${myIssues} OR i.assigned_to = ${viewerId ?? null}::uuid)
        AND (NOT ${openOnly} OR i.status NOT IN ('resolved','closed','void'))
        AND (${query.search ?? null}::text IS NULL OR
          to_tsvector('english', i.title || ' ' || coalesce(i.description,''))
          @@ plainto_tsquery('english', ${query.search ?? null}))
        AND (${isolateToViewer} = false OR i.created_by = ${viewerId ?? null}::uuid)
      ORDER BY
        CASE i.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        i.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  // ── Find one ──────────────────────────────────────────────────────────────
  // viewerId is optional and only matters for subcontractor isolation (see
  // isProjectSubcontractor()): every internal caller (update/close/
  // delete/forward/...) omits it and is completely unaffected; only the
  // controller's own GET :id route passes it.
  async findOne(companyId: string, projectId: string, issueId: string, viewerId?: string): Promise<IssueDetailItem> {
    const [issue] = await this.db.withTenant(companyId, sql => sql<IssueDetailItem[]>`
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
    // Unlike RFIs (which give subcontractors a read-only view of the Main
    // Contractor's RFIs), the Issues/Snags matrix row grants Subcontractor only
    // its own issues, so a subcontractor viewer sees no issue they didn't create.
    if (issue.createdBy !== viewerId && await isProjectSubcontractor(this.db, companyId, projectId, viewerId)) {
      throw new NotFoundException(`Issue ${issueId} not found.`);
    }
    if (issue.screenshotStorageKey) {
      return { ...issue, screenshotUrl: await this.storage.getReadUrl(issue.screenshotStorageKey) };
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
        LEFT JOIN bim_elements el ON el.id = loc.element_id
        WHERE loc.id = ${refs.locationId ?? null} AND loc.company_id = ${companyId}
          AND COALESCE(b.project_id, d.project_id, el.project_id) = ${projectId}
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
  // Cannot set status to 'closed' (UpdateIssueDto rejects that value): closing
  // only happens through close() below, which enforces the approver and
  // evidence rules.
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

    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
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
        tags                = COALESCE(${dto.tags ?? null}::text[], tags),
        updated_at          = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // Log status change activity automatically
    if (dto.status && dto.status !== existing.status) {
      await this.addActivity(companyId, projectId, issueId, userId, {
        activityType: 'status_change',
        fromValue: existing.status,
        toValue: dto.status,
      });
      void this.webhooks.emitEvent(companyId, 'issue.status_changed', {
        issue: updated, fromStatus: existing.status, toStatus: dto.status,
      });
      if (isFinalIssueStatus(dto.status)) {
        await this.closeOutPendingNotifications(companyId, issueId);
      }
    }

    // Every assignment change is part of the permanent history (who handed it to whom, and when).
    if (dto.assignedTo && dto.assignedTo !== existing.assignedTo) {
      await this.addActivity(companyId, projectId, issueId, userId, {
        activityType: 'assigned',
        fromValue: existing.assignedTo ?? undefined,
        toValue: dto.assignedTo,
      });
    }

    // Notify the new assignee on (re)assignment
    if (dto.assignedTo && dto.assignedTo !== existing.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'issue_assigned',
        title: `You were assigned to issue ${existing.issueNumber}: ${updated.title}`,
        resourceType: 'issue',
        resourceId: issueId,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(updated.priority),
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
  // Evidence-based close-out: only a permitted approver (isPermittedApprover()
  // below) may close, and only once at least one capture is attached as
  // evidence. The creator has no bypass. Not gated by @RequireProjectPermission
  // at the controller; the role check happens here.
  async close(companyId: string, projectId: string, issueId: string, userId: string, userRole: CompanyRole) {
    const existing = await this.findOne(companyId, projectId, issueId);
    if (existing.status === 'closed') return existing;

    if (!(await this.isPermittedApprover(companyId, userRole, projectId, userId))) {
      throw new ForbiddenException({
        code: 'NOT_PERMITTED_APPROVER',
        message: 'Closing an issue requires sign-off from a permitted role (an engineering manager or company admin).',
      });
    }

    const evidence = await this.findEvidence(companyId, issueId);
    if (!evidence) throw evidenceRequired();

    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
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
      fromValue: existing.status,
      toValue: 'closed',
      captureId: evidence.captureId,
    });

    await this.closeOutPendingNotifications(companyId, issueId);
    await this.riskSync.recalc(companyId, projectId, 'issue', issueId);
    return updated;
  }

  // ── Delete ────────────────────────────────────────────────────────────────
  async delete(companyId: string, projectId: string, issueId: string, userId: string, userRole: CompanyRole) {
    const issue = await this.findOne(companyId, projectId, issueId);
    // Only the creator or engineering_manager and above may delete. Weight-based,
    // not a role list, so super_admin and technical_director pass too.
    const weight = COMPANY_ROLE_WEIGHT[userRole] ?? 0;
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
    return { message: `Issue ${issue.issueNumber} deleted.` };
  }

  // Loops the single-item delete() above so its creator-or-admin check
  // runs per issue; one the caller isn't allowed to delete (or that's
  // already gone) is skipped rather than failing the whole batch, same
  // "don't let one bad item block the rest" shape bulkClose() already has.
  async bulkDelete(companyId: string, projectId: string, issueIds: string[], userId: string, userRole: CompanyRole) {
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
    // addAttachment() below): resolve it to a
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
        ? await sql<Pick<Issue, 'projectId' | 'assignedTo' | 'issueNumber' | 'title'>[]>`SELECT project_id, assigned_to, issue_number, title FROM issues WHERE id = ${issueId} AND company_id = ${companyId}`
        : [undefined];
      return { activity, issue };
    });

    if (dto.activityType === 'comment' && issue?.assignedTo && issue.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: issue.assignedTo,
        type: 'issue_comment',
        title: `New comment on issue ${issue.issueNumber ?? ''}: ${issue.title}`,
        body: dto.content,
        resourceType: 'issue',
        resourceId: issueId,
        projectId: issue.projectId,
        createdBy: userId,
        category: 'issue',
        priority: 'normal',
      });
    }

    return activity;
  }

  // Who may close an issue (close(), bulkClose(), forceStatus()). Any of:
  // 1. engineering_manager or above by role weight (the same threshold RolesGuard
  //    applies; close() is ungated at the controller, so it is checked here);
  // 2. an operational close role (ISSUE_OPERATIONAL_CLOSE_ROLES);
  // 3. an org category whose Issues/Snags matrix row grants close (e.g. QAQC Team);
  // 4. a manage_issues grant on the project, which includes its project_lead.
  private async isPermittedApprover(companyId: string, userRole: CompanyRole, projectId: string, userId: string): Promise<boolean> {
    const weight = COMPANY_ROLE_WEIGHT[userRole] ?? 0;
    if (weight >= COMPANY_ROLE_WEIGHT.engineering_manager) return true;
    if (ISSUE_OPERATIONAL_CLOSE_ROLES.includes(userRole)) return true;
    if (categoryCan(getOrgCategory(userRole), 'issues_snags', 'close')) return true;
    return this.projectAuth.hasProjectPermission({ companyId, id: userId, companyRole: userRole }, projectId, 'manage_issues');
  }

  // What justifies closing this issue: a linked capture (the primary one if marked, else the latest; it is named on
  // the closure's audit row), or a photo, video or scanned document attached to the issue. null = no closing.
  private async findEvidence(companyId: string, issueId: string): Promise<{ captureId?: string } | null> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT capture_id FROM (
        SELECT capture_id, is_primary, created_at FROM issue_captures
        WHERE issue_id = ${issueId} AND company_id = ${companyId}
        UNION ALL
        SELECT NULL::uuid, false, created_at FROM issue_activities
        WHERE issue_id = ${issueId} AND company_id = ${companyId}
          AND lower(substring(attachment_name from '[^.]*$')) = ANY(${[...ISSUE_EVIDENCE_EXTENSIONS]})
      ) evidence
      ORDER BY is_primary DESC, (capture_id IS NOT NULL) DESC, created_at DESC
      LIMIT 1
    `);
    return row ? { captureId: (row.captureId as string | null) ?? undefined } : null;
  }

  // Proof of the fix, attached after the issue was raised or last sent back: a photo, video or scan by the person
  // submitting, or a remedy PDF (a revised sequence, a new construction joint detail) from a colleague other than the
  // person who raised it. The raiser's own attachments describe the problem, not the work done.
  private async hasCompletionProof(companyId: string, issueId: string, userId: string): Promise<boolean> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      WITH since AS (
        SELECT COALESCE(
          (SELECT max(created_at) FROM issue_activities WHERE issue_id = ${issueId} AND company_id = ${companyId} AND activity_type = 'reopened'),
          (SELECT created_at FROM issues WHERE id = ${issueId} AND company_id = ${companyId})
        ) AS at
      )
      SELECT 1 AS ok FROM issue_captures, since
        WHERE issue_id = ${issueId} AND company_id = ${companyId} AND added_by = ${userId} AND created_at > since.at
      UNION ALL
      SELECT 1 FROM issue_activities a, since
        WHERE a.issue_id = ${issueId} AND a.company_id = ${companyId} AND a.created_at > since.at
          AND lower(substring(a.attachment_name from '[^.]*$')) = ANY(${[...ISSUE_EVIDENCE_EXTENSIONS]})
          AND (a.performed_by = ${userId} OR (lower(a.attachment_name) LIKE '%.pdf'
            AND a.performed_by <> (SELECT created_by FROM issues WHERE id = ${issueId} AND company_id = ${companyId})))
      LIMIT 1
    `);
    return Boolean(row);
  }

  // The evidence photos attached to this issue, for the close-out UI to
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
    const files = await this.db.withTenant(companyId, sql => sql`
      SELECT a.id, a.attachment_name, a.attachment_url, a.created_at, u.first_name || ' ' || u.last_name AS added_by_name
      FROM issue_activities a
      JOIN users u ON u.id = a.performed_by
      WHERE a.issue_id = ${issueId} AND a.company_id = ${companyId}
        AND lower(substring(a.attachment_name from '[^.]*$')) = ANY(${[...ISSUE_EVIDENCE_EXTENSIONS]})
      ORDER BY a.created_at DESC
    `);
    const keys = [...rows.flatMap(r => [r.thumbnailKey, r.originalKey]), ...files.map(f => f.attachmentUrl)].filter(Boolean) as string[];
    const urlMap = await this.storage.resolveUrls(keys);
    return [
      ...rows.map(r => ({
        ...r,
        thumbnailUrl: (r.thumbnailKey ? urlMap.get(r.thumbnailKey as string) : undefined) ?? urlMap.get(r.originalKey as string),
      })),
      ...files.map(f => ({
        id: f.id, createdAt: f.createdAt, addedByName: f.addedByName,
        fileName: f.attachmentName, fileUrl: urlMap.get(f.attachmentUrl as string),
      })),
    ];
  }

  // ── Add evidence capture ──────────────────────────────────────────────────
  async addCapture(companyId: string, projectId: string, issueId: string, userId: string, captureId: string, isPrimary = false, caption?: string) {
    await this.assertIssueInProject(companyId, projectId, issueId);
    // The evidence capture must belong to this project too.
    await this.assertLinkedResourcesInProject(companyId, projectId, { captureId });
    const [link] = await this.db.withTenant(companyId, async (sql) => {
      const rows = await sql`
      INSERT INTO issue_captures (issue_id, capture_id, company_id, is_primary, caption, added_by)
      VALUES (${issueId}, ${captureId}, ${companyId}, ${isPrimary}, ${caption ?? null}, ${userId})
      ON CONFLICT (issue_id, capture_id) DO UPDATE SET caption = ${caption ?? null}
      RETURNING *
    `;
      await markIssueEvidence(sql, companyId, captureId, userId);
      return rows;
    });
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'capture_added',
      captureId,
      content: caption,
    });
    return link;
  }

  // ── Get issues for a BIM element ──────────────────────────────────────────
  // /elements/:id/issues has no project in its path, so the subcontractor guard
  // cannot narrow it; a subcontractor gets only their own issues from here.
  async getByElement(companyId: string, elementId: string, viewerId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT i.*, u.first_name || ' ' || u.last_name AS assigned_to_name
      FROM issues i
      LEFT JOIN users u ON u.id = i.assigned_to
      WHERE i.element_id = ${elementId} AND i.company_id = ${companyId}
        AND i.status NOT IN ('resolved', 'closed', 'void')
        AND (i.created_by = ${viewerId} OR NOT EXISTS (
          SELECT 1 FROM project_members pm
          WHERE pm.project_id = i.project_id AND pm.user_id = ${viewerId} AND pm.role = 'subcontractor'
        ))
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

  // ══════════════════════════════════════════════════════════════════════
  // Workflow actions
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
  async forward(companyId: string, projectId: string, issueId: string, userId: string, userRole: CompanyRole, dto: ForwardIssueDto) {
    const existing = await this.findOne(companyId, projectId, issueId);
    const isCurrentAssignee = existing.assignedTo === userId;
    const isCreator = existing.createdBy === userId;
    if (!isCurrentAssignee && !isCreator && !(await this.isPermittedApprover(companyId, userRole, projectId, userId))) {
      throw new ForbiddenException({
        code: 'NOT_ISSUE_ASSIGNEE',
        message: 'Only the current assignee, the issue creator or an authorised engineer can forward this issue.',
      });
    }
    if (isFinalIssueStatus(existing.status) || existing.status === 'pending_verification') {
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

    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
      UPDATE issues SET assigned_to = ${dto.toUserId}::uuid, updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'forward',
      fromValue: existing.assignedTo ?? undefined,
      toValue: dto.toUserId,
      content: dto.comment,
    });

    if (dto.toUserId !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.toUserId,
        type: 'issue_assigned',
        title: `Issue ${existing.issueNumber} was forwarded to you: ${existing.title}`,
        resourceType: 'issue',
        resourceId: issueId,
        projectId,
        createdBy: userId,
        category: 'assignment',
        priority: toNotificationPriority(existing.priority),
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
  async getViewerActions(companyId: string, projectId: string, issue: { status: string; assignedTo?: unknown; createdBy?: unknown }, userId: string, userRole: CompanyRole): Promise<IssueViewerActions> {
    const isAssignee = issue.assignedTo === userId;
    const isCreator = issue.createdBy === userId;
    const finished = isFinalIssueStatus(issue.status);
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
  async submitCorrectiveAction(companyId: string, projectId: string, issueId: string, userId: string, userRole: CompanyRole, dto: { action: string; comment?: string }) {
    const existing = await this.findOne(companyId, projectId, issueId, userId);
    const actions = await this.getViewerActions(companyId, projectId, existing, userId, userRole);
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
    if (!(await this.hasCompletionProof(companyId, issueId, userId))) {
      throw new BadRequestException({ code: 'EVIDENCE_REQUIRED', message: 'Attach a photo or video of the completed work, or the remedy document as a PDF, then submit.' });
    }
    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
      UPDATE issues SET status = 'pending_verification', updated_at = NOW()
      WHERE id = ${issueId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'corrective_action', content: dto.comment?.trim() ? `${text}\n\n${dto.comment.trim()}` : text,
    });
    await this.addActivity(companyId, projectId, issueId, userId, {
      activityType: 'status_change', fromValue: existing.status, toValue: 'pending_verification',
    });
    if (existing.createdBy && existing.createdBy !== userId) {
      await this.notifications.create(companyId, {
        userId: existing.createdBy,
        type: 'issue_pending_verification',
        title: `Corrective action submitted on ${existing.issueNumber}: please verify`,
        body: text,
        resourceType: 'issue', resourceId: issueId, projectId, createdBy: userId,
        category: 'issue', priority: toNotificationPriority(existing.priority), actionRequired: true,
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
    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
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
        userId: existing.assignedTo,
        type: resolving ? 'issue_resolved' : 'issue_reopened',
        title: resolving
          ? `Issue ${existing.issueNumber} was verified and RESOLVED`
          : `Issue ${existing.issueNumber} was reopened: corrective action not accepted`,
        body: comment || undefined,
        resourceType: 'issue', resourceId: issueId, projectId, createdBy: userId,
        category: 'issue', priority: resolving ? 'normal' : toNotificationPriority(existing.priority), actionRequired: !resolving,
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
    if (isClosedIssueStatus(existing.status) && !isFinalIssueStatus(dto.status)) {
      throw closedIssueError();
    }
    const isClosing = dto.status === 'closed' && existing.status !== 'closed';

    // The force-status path is @Roles-gated to the same approvers close()
    // requires, and closing through it needs evidence just the same.
    let evidence: { captureId?: string } | null = null;
    if (isClosing) {
      evidence = await this.findEvidence(companyId, issueId);
      if (!evidence) throw evidenceRequired();
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql<Issue[]>`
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
      fromValue: existing.status,
      toValue: dto.status,
      captureId: evidence?.captureId,
    });

    if (dto.status !== existing.status) {
      void this.webhooks.emitEvent(companyId, 'issue.status_changed', {
        issue: updated, fromStatus: existing.status, toStatus: dto.status,
      });
    }
    if (isFinalIssueStatus(dto.status)) {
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
  // Same permitted-role-and-evidence rule as the single-issue close(); an
  // issue with no evidence attached is treated like one the caller isn't allowed to touch:
  // silently skipped (reported back via `skipped`) rather than failing the
  // whole batch, same "don't let one bad item block the rest" shape this
  // method already had.
  async bulkClose(companyId: string, projectId: string, userId: string, userRole: CompanyRole, dto: BulkCloseIssuesDto) {
    const isAdmin = await this.isPermittedApprover(companyId, userRole, projectId, userId);
    const result = await this.db.withTenant(companyId, async (sql) => {
      const targets = await sql`
        SELECT i.id, i.status, i.issue_number,
          (SELECT ic.capture_id FROM issue_captures ic WHERE ic.issue_id = i.id AND ic.company_id = ${companyId}
           ORDER BY ic.is_primary DESC, ic.created_at DESC LIMIT 1) AS evidence_capture_id,
          EXISTS (SELECT 1 FROM issue_activities a WHERE a.issue_id = i.id
            AND lower(substring(a.attachment_name from '[^.]*$')) = ANY(${[...ISSUE_EVIDENCE_EXTENSIONS]})) AS has_file
        FROM issues i
        WHERE i.id = ANY(${dto.issueIds}::uuid[])
          AND i.project_id = ${projectId} AND i.company_id = ${companyId}
          AND i.status <> 'closed'
          AND ${isAdmin}
      `;
      const withEvidence = targets.filter(t => t.evidenceCaptureId || t.hasFile);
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

  // ── Attachments ─────────────────────────────────────────────────────────
  // Step 1 of the presigned-PUT pattern (see documents.service.ts /
  // captures.service.ts for the reference shape): validate extension +
  // declared size, then hand back a presigned PUT URL. The client uploads
  // directly to storage; our API never sees the file bytes.
  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: IssueAttachmentUploadUrlDto) {
    await assertProjectInCompany(this.db, companyId, projectId);

    const quota = await checkStorageQuota(this.db, companyId, dto.sizeBytes);
    if (!quota.allowed) throw new ForbiddenException(quota.reason);

    return presignAttachmentUpload(this.storage, {
      companyId, projectId, folder: 'issues', filename: dto.filename, sizeBytes: dto.sizeBytes,
      allowedExtensions: new Set(ISSUE_FILE_EXTENSIONS), maxBytes: issueFileMaxBytes(dto.filename),
    });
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
    const actualSizeBytes = await verifyUploadedSize(this.storage, dto.storageKey, issueFileMaxBytes(dto.storageKey), { noun: 'file', before: 'adding the attachment', limitFor: 'an attachment' });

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

}