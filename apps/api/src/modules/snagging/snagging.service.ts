import { Injectable, Logger, Optional, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService, toNotificationPriority } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { RiskService } from '../risk/risk.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import type { CreateSnagItemDto } from './dto/create-snag-item.dto';
import type { UpdateSnagItemDto } from './dto/update-snag-item.dto';
import type { AddSnagActivityDto } from './dto/add-snag-activity.dto';
import type { ForwardSnagDto } from './dto/forward-snag.dto';
import type { ForceSnagStatusDto } from './dto/force-snag-status.dto';
import type { SnagAttachmentUploadUrlDto } from './dto/snag-attachment-upload-url.dto';
import type { AddSnagAttachmentDto } from './dto/add-snag-attachment.dto';
import { ATTACHMENT_MAX_SIZE as SNAG_ATTACHMENT_MAX_SIZE, ATTACHMENT_ALLOWED_EXTENSIONS as SNAG_ATTACHMENT_ALLOWED_EXTENSIONS } from '../../common/constants/attachment-limits';
import type { PaginationQuery } from '@engineeringos/types';
import { numericCounts } from '../../common/numeric-counts';

@Injectable()
export class SnaggingService {
  private readonly logger = new Logger(SnaggingService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly projectAuth: ProjectAuthorizationService,
    // @Optional(): see RfisService's identical comment on its own
    // constructor; keeps the existing snagging.service.spec.ts call sites
    // (which construct SnaggingService with the pre-existing 3-arg list)
    // working unchanged; SnaggingModule registers RiskModule as a real
    // provider, so production always gets a live instance here.
    @Optional() private readonly risk?: RiskService,
  ) {}

  // Event-driven incremental risk recalculation (brief section 41); see
  // RfisService.triggerRiskRecalc()'s identical comment for the full
  // rationale.
  private async triggerRiskRecalc(companyId: string, projectId: string, snagId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.recalculateForEntity(companyId, projectId, 'snag_item', snagId);
    } catch (err) {
      this.logger.warn(`Risk recalculation failed for snag item ${snagId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // The removal half of the same event-driven pattern (RiskService.
  // removeEntityNode()'s own comment has the full story): fired after a
  // successful delete so a deleted snag item's risk, signals and graph
  // edges don't linger forever, including through a full Risk Intelligence
  // "Refresh" -- nothing previously called this at all.
  private async triggerRiskRemoval(companyId: string, snagId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.removeEntityNode(companyId, 'snag_item', snagId);
    } catch (err) {
      this.logger.warn(`Risk node removal failed for snag item ${snagId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // withTenant required for the projects lookup: projects carries the tenant_isolation
  // RLS policy. A plain this.db.query() never sets app.current_company_id, so under any DB
  // role that isn't the table owner/a superuser this SELECT sees no rows and silently falls
  // back to the generic 'PRJ' prefix instead of the real project code.
  private async generateSnagNumber(companyId: string, projectId: string): Promise<string> {
    return this.db.withTenant(companyId, async (sql) => {
      const [proj] = await sql`SELECT code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      const prefix = (proj?.code as string ?? 'PRJ').toUpperCase();
      const [cnt] = await sql`SELECT COUNT(*) AS n FROM snag_items WHERE project_id = ${projectId}`;
      const seq = String(Number(cnt.n) + 1).padStart(4, '0');
      return `${prefix}-SNAG-${seq}`;
    });
  }

  // H-1 follow-up: create()/update() accept optional building/level/location
  // references that were never checked against this project; a user
  // authorized for Project A could attach Project B's building/level/
  // location to a snag item by supplying its id. findAll()/findOne() both
  // JOIN buildings/levels for display (building_name/level_name), so an
  // unchecked cross-project id was a real metadata leak there, not merely
  // a dangling reference. Mirrors buildings.service.ts's own asserts for
  // this same building/level/location chain.
  private async assertLinkedResourcesInProject(companyId: string, projectId: string, refs: {
    buildingId?: string | null; levelId?: string | null; locationId?: string | null;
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
  }

  async create(companyId: string, projectId: string, userId: string, dto: CreateSnagItemDto) {
    await this.assertLinkedResourcesInProject(companyId, projectId, {
      buildingId: dto.buildingId, levelId: dto.levelId, locationId: dto.locationId,
    });
    const snagNumber = await this.generateSnagNumber(companyId, projectId);
    // withTenant required: snag_items carries the FORCED tenant_isolation RLS policy (migration 053);
    // a plain this.db.query() sets no app.current_company_id, so the insert was rejected with
    // "new row violates row-level security policy" (create and convert-pin-to-snag both failed).
    const [snag] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO snag_items (
        company_id, project_id, snag_number, title, description, location, location_id,
        building_id, level_id, trade, priority, assigned_to, due_date, status, created_by
      ) VALUES (
        ${companyId}, ${projectId}, ${snagNumber}, ${dto.title}, ${dto.description ?? null},
        ${dto.location ?? null}, ${dto.locationId ?? null}, ${dto.buildingId ?? null}, ${dto.levelId ?? null},
        ${dto.trade ?? null}, ${dto.priority ?? 'medium'},
        ${dto.assignedTo ?? null}, ${dto.dueDate ?? null}, 'open', ${userId}
      )
      RETURNING *`);

    if (dto.assignedTo && dto.assignedTo !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.assignedTo,
        type: 'snag_assigned',
        title: `You were assigned snag item ${snagNumber}: ${dto.title}`,
        resourceType: 'snag_item',
        projectId,
        resourceId: snag.id as string,
        createdBy: userId,
        category: 'sor',
        priority: toNotificationPriority(snag.priority as string | null),
        actionRequired: true,
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, snag.id as string);
    return snag;
  }

  async findAll(companyId: string, projectId: string, query: PaginationQuery & { status?: string; priority?: string }) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT s.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        bld.name AS building_name,
        lvl.name AS level_name,
        COUNT(*) OVER() AS full_count
      FROM snag_items s
      LEFT JOIN users u_c ON u_c.id = s.created_by
      LEFT JOIN users u_a ON u_a.id = s.assigned_to
      LEFT JOIN buildings bld ON bld.id = s.building_id
      LEFT JOIN levels lvl    ON lvl.id = s.level_id
      WHERE s.project_id = ${projectId} AND s.company_id = ${companyId}
        AND (${query.status ?? null}::text IS NULL OR s.status = ${query.status ?? null})
        AND (${query.priority ?? null}::text IS NULL OR s.priority = ${query.priority ?? null})
      ORDER BY
        CASE s.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        s.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async findOne(companyId: string, projectId: string, snagId: string) {
    const [snag] = await this.db.withTenant(companyId, sql => sql`
      SELECT s.*,
        u_c.first_name || ' ' || u_c.last_name AS created_by_name,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name,
        bld.name AS building_name,
        lvl.name AS level_name
      FROM snag_items s
      LEFT JOIN users u_c ON u_c.id = s.created_by
      LEFT JOIN users u_a ON u_a.id = s.assigned_to
      LEFT JOIN buildings bld ON bld.id = s.building_id
      LEFT JOIN levels lvl    ON lvl.id = s.level_id
      WHERE s.id = ${snagId} AND s.project_id = ${projectId} AND s.company_id = ${companyId}
    `);
    if (!snag) throw new NotFoundException(`Snag item ${snagId} not found.`);
    return snag;
  }

  async update(companyId: string, projectId: string, snagId: string, userId: string, dto: UpdateSnagItemDto) {
    const existing = await this.findOne(companyId, projectId, snagId);
    await this.assertLinkedResourcesInProject(companyId, projectId, {
      buildingId: dto.buildingId, levelId: dto.levelId, locationId: dto.locationId,
    });
    // The two-step closure this feature is built around: a trade marks an
    // item 'fixed', then a supervisor 'verifies' it separately; each
    // transition stamps its own timestamp/actor, and only fires once (a
    // status update that doesn't actually cross that specific transition,
    // e.g. re-saving while already 'fixed', must not re-stamp it).
    const isBeingFixed = Boolean(dto.status === 'fixed' && existing.status !== 'fixed');
    const isBeingVerified = Boolean(dto.status === 'verified' && existing.status !== 'verified');

    // withTenant required: same FORCED tenant_isolation policy as the insert above.
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE snag_items SET
        title       = COALESCE(${dto.title ?? null}, title),
        description = COALESCE(${dto.description ?? null}, description),
        location    = COALESCE(${dto.location ?? null}, location),
        location_id = COALESCE(${dto.locationId ?? null}::uuid, location_id),
        building_id = COALESCE(${dto.buildingId ?? null}::uuid, building_id),
        level_id    = COALESCE(${dto.levelId ?? null}::uuid, level_id),
        trade       = COALESCE(${dto.trade ?? null}, trade),
        priority    = COALESCE(${dto.priority ?? null}, priority),
        status      = COALESCE(${dto.status ?? null}, status),
        assigned_to = COALESCE(${dto.assignedTo ?? null}::uuid, assigned_to),
        due_date    = COALESCE(${dto.dueDate ?? null}::timestamptz, due_date),
        fixed_at    = CASE WHEN ${isBeingFixed} THEN NOW() ELSE fixed_at END,
        fixed_by    = CASE WHEN ${isBeingFixed} THEN ${userId}::uuid ELSE fixed_by END,
        verified_at = CASE WHEN ${isBeingVerified} THEN NOW() ELSE verified_at END,
        verified_by = CASE WHEN ${isBeingVerified} THEN ${userId}::uuid ELSE verified_by END,
        updated_at  = NOW()
      WHERE id = ${snagId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // Log status change activity automatically: mirrors IssuesService.update()'s
    // existing behavior for issues, added here now for snag items too.
    if (dto.status && dto.status !== existing.status) {
      await this.addActivity(companyId, projectId, snagId, userId, {
        activityType: 'status_change',
        fromValue: existing.status as string,
        toValue: dto.status,
      });
    }

    await this.triggerRiskRecalc(companyId, projectId, snagId);
    return updated;
  }

  // withTenant required: snag_items carries the tenant_isolation RLS policy
  // (migration 053) and FORCES it, so a plain this.db.query() DELETE sets no
  // app.current_company_id and silently matches 0 rows -- reporting success
  // while the row stays in the DB forever. Same bug class documented on
  // captures.service.ts's own delete().
  async delete(companyId: string, projectId: string, snagId: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM snag_items WHERE id = ${snagId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`Snag item ${snagId} not found.`);
    await this.triggerRiskRemoval(companyId, snagId);
    return { message: 'Snag item deleted.' };
  }

  async bulkDelete(companyId: string, projectId: string, snagIds: string[]) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM snag_items WHERE id = ANY(${snagIds}::uuid[]) AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    await Promise.all(snagIds.map(id => this.triggerRiskRemoval(companyId, id)));
    return { deleted: result.count, failed: snagIds.length - result.count };
  }

  async getSummary(companyId: string, projectId: string) {
    const [summary] = await this.db.withTenant(companyId, sql => sql`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = 'open') AS open,
        COUNT(*) FILTER (WHERE status = 'fixed') AS fixed,
        COUNT(*) FILTER (WHERE status = 'verified') AS verified,
        COUNT(*) FILTER (WHERE due_date < NOW() AND status IN ('open', 'fixed')) AS overdue
      FROM snag_items
      WHERE project_id = ${projectId} AND company_id = ${companyId}
    `);
    return numericCounts(summary);
  }

  // ── Reports KPI breakdown ────────────────────────────────────────────────
  // Sibling to getSummary() above; same reasoning as
  // IssuesService.getKpiBreakdown(): getSummary()'s shape is left untouched
  // since other pages already depend on it. Same GROUP BY / fold-in-JS
  // pattern, keyed on trade instead of discipline.
  async getKpiBreakdown(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT status, priority, trade, COUNT(*) AS count
      FROM snag_items
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      GROUP BY status, priority, trade
    `);

    const byStatus: Record<string, number> = {};
    const byPriority: Record<string, number> = {};
    const byTrade: Record<string, number> = {};
    for (const row of rows) {
      const count = Number(row.count);
      const status = row.status as string;
      const priority = row.priority as string;
      const trade = (row.trade as string | null) ?? 'other';
      byStatus[status] = (byStatus[status] ?? 0) + count;
      byPriority[priority] = (byPriority[priority] ?? 0) + count;
      byTrade[trade] = (byTrade[trade] ?? 0) + count;
    }
    return { byStatus, byPriority, byTrade };
  }

  // Mirrors findAll()'s join pattern (assigned_to_name via u_a): used by
  // the Reports KPI dashboard/PDF for its "currently open" table. 'open'/
  // 'fixed' matches this codebase's own definition of "active" snag items
  // (see getSummary()'s overdue filter above).
  async getOpenList(companyId: string, projectId: string, limit = 50) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT
        s.id, s.snag_number, s.title, s.status, s.priority, s.trade, s.location, s.due_date,
        u_a.first_name || ' ' || u_a.last_name AS assigned_to_name
      FROM snag_items s
      LEFT JOIN users u_a ON u_a.id = s.assigned_to
      WHERE s.project_id = ${projectId} AND s.company_id = ${companyId}
        AND s.status IN ('open', 'fixed')
      ORDER BY
        CASE s.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        s.created_at DESC
      LIMIT ${limit}
    `);
  }

  // ══════════════════════════════════════════════════════════════════════
  // Workflow actions: mirrors IssuesService's equivalent methods exactly
  // in structure, differing only in table/column names.
  // ══════════════════════════════════════════════════════════════════════

  // ── Activities ────────────────────────────────────────────────────────────
  async getActivities(companyId: string, projectId: string, snagId: string) {
    // findOne's own query already enforces snag_item.project_id = projectId
    // (H-1 fix: this previously scoped only by company_id, letting a user
    // authorized for a different project in the same company read any
    // snag item's activity feed by guessing/enumerating its UUID).
    await this.findOne(companyId, projectId, snagId);
    const activities = await this.db.withTenant(companyId, sql => sql`
      SELECT a.*, u.first_name || ' ' || u.last_name AS performed_by_name, u.avatar_url
      FROM snag_activities a
      JOIN users u ON u.id = a.performed_by
      WHERE a.snag_item_id = ${snagId} AND a.company_id = ${companyId}
      ORDER BY a.created_at ASC
    `);

    // attachment_url stores the raw storage key, not a usable link (see
    // addAttachment() below): resolve it to a presigned read URL under a
    // *different* field (attachmentReadUrl), same pattern as
    // issues.service.ts's getActivities().
    return Promise.all(activities.map(async (activity) => {
      if (!activity.attachmentUrl) return activity;
      return { ...activity, attachmentReadUrl: await this.storage.getReadUrl(activity.attachmentUrl as string) };
    }));
  }

  async addActivity(companyId: string, projectId: string, snagId: string, userId: string, dto: AddSnagActivityDto) {
    // H-1 fix: see getActivities()'s identical comment above.
    await this.findOne(companyId, projectId, snagId);
    return this.db.withTenant(companyId, async (sql) => {
      const [activity] = await sql`
        INSERT INTO snag_activities (
          snag_item_id, company_id, activity_type, content,
          from_value, to_value, performed_by
        ) VALUES (
          ${snagId}, ${companyId}, ${dto.activityType}, ${dto.content ?? null},
          ${dto.fromValue ?? null}, ${dto.toValue ?? null}, ${userId}
        )
        RETURNING *
      `;
      // Update snag item updated_at
      await sql`UPDATE snag_items SET updated_at = NOW() WHERE id = ${snagId} AND company_id = ${companyId}`;
      return activity;
    });
  }

  // ── Forward ─────────────────────────────────────────────────────────────
  // Reassigns the snag item to another user and logs a 'forward' activity.
  async forward(companyId: string, projectId: string, snagId: string, userId: string, dto: ForwardSnagDto) {
    const existing = await this.findOne(companyId, projectId, snagId);

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE snag_items SET assigned_to = ${dto.toUserId}::uuid, updated_at = NOW()
      WHERE id = ${snagId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, snagId, userId, {
      activityType: 'forward',
      fromValue: (existing.assignedTo as string | null) ?? undefined,
      toValue: dto.toUserId,
      content: dto.comment,
    });

    if (dto.toUserId !== userId) {
      await this.notifications.create(companyId, {
        userId: dto.toUserId,
        type: 'snag_assigned',
        title: `Snag item ${existing.snagNumber as string} was forwarded to you: ${existing.title as string}`,
        resourceType: 'snag_item',
        resourceId: snagId,
        projectId,
        createdBy: userId,
        category: 'sor',
        priority: toNotificationPriority(existing.priority as string | null),
        actionRequired: true,
      });
    }

    return updated;
  }

  // ── Verify ────────────────────────────────────────────────────────────
  // RBAC Phase 3: a dedicated fixed -> verified transition, distinct from
  // the generic update() path above. update() stays exactly as it was;
  // still reachable by anyone holding manage_project_records for every
  // status value including 'verified', so nothing existing loses access.
  // This route exists so an admin can ALSO grant just this one step (via
  // the narrower verify_snag_items permission) to someone who should sign
  // off on a fix without being able to mark their own fix as fixed, edit
  // the snag, or do anything else manage_project_records covers;
  // segregation of duties, same rationale as RFI's manage_rfis/approve_rfis
  // split (Phase 2). Gated at the controller with
  // @RequireProjectPermission('manage_project_records', 'verify_snag_items')
  // (OR, not AND): this method itself only re-validates the state
  // transition, not authorization, which the guard already covers.
  async verify(companyId: string, projectId: string, snagId: string, userId: string) {
    const existing = await this.findOne(companyId, projectId, snagId);
    if (existing.status !== 'fixed') {
      throw new BadRequestException(`Only a 'fixed' snag item can be verified (current status: '${existing.status as string}').`);
    }
    // Owner's org-category RBAC sprint: segregation of duties for the
    // fixed -> verified sign-off step; the same person who marked a snag
    // 'fixed' (via update(), manage_project_records) must not also be the
    // one who verifies it (via verify_snag_items/manage_project_records).
    // The doc comment on PROJECT_PERMISSIONS.verify_snag_items already
    // described this as the intent when that permission was added, but
    // nothing actually checked it until now; a real gap found while
    // implementing the new matrix's QAQC Team Approve/Close grant for this
    // module.
    if (existing.fixedBy === userId) {
      throw new ForbiddenException({
        code: 'CANNOT_SELF_VERIFY',
        message: 'You cannot verify a snag item you marked as fixed yourself -- a different person must sign off.',
      });
    }

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE snag_items SET
        status      = 'verified',
        verified_at = NOW(),
        verified_by = ${userId}::uuid,
        updated_at  = NOW()
      WHERE id = ${snagId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, snagId, userId, {
      activityType: 'status_change',
      fromValue: 'fixed',
      toValue: 'verified',
    });

    await this.triggerRiskRecalc(companyId, projectId, snagId);
    return updated;
  }

  // ── Admin force-status ─────────────────────────────────────────────────
  // Bypasses the normal update() path entirely; distinct, @Roles-gated
  // path that logs a dedicated 'status_force' activity instead of
  // 'status_change'. Snag items have no closed_at/closed_by columns (see
  // 018_snag_items.sql): but they DO have fixed_at/fixed_by/verified_at/
  // verified_by, which update() (above) already stamps on the equivalent
  // transitions. Bypassing that bookkeeping here left a real gap: a force-
  // verified snag showed the "Verified" badge with no verified date/actor,
  // a misleading audit trail. Mirrors update()'s isBeingFixed/isBeingVerified
  // pattern exactly.
  async forceStatus(companyId: string, projectId: string, snagId: string, userId: string, dto: ForceSnagStatusDto) {
    const existing = await this.findOne(companyId, projectId, snagId);
    const isBeingFixed = Boolean(dto.status === 'fixed' && existing.status !== 'fixed');
    const isBeingVerified = Boolean(dto.status === 'verified' && existing.status !== 'verified');

    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE snag_items SET
        status      = ${dto.status},
        fixed_at    = CASE WHEN ${isBeingFixed} THEN NOW() ELSE fixed_at END,
        fixed_by    = CASE WHEN ${isBeingFixed} THEN ${userId}::uuid ELSE fixed_by END,
        verified_at = CASE WHEN ${isBeingVerified} THEN NOW() ELSE verified_at END,
        verified_by = CASE WHEN ${isBeingVerified} THEN ${userId}::uuid ELSE verified_by END,
        updated_at  = NOW()
      WHERE id = ${snagId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    await this.addActivity(companyId, projectId, snagId, userId, {
      activityType: 'status_force',
      fromValue: existing.status as string,
      toValue: dto.status,
    });

    await this.triggerRiskRecalc(companyId, projectId, snagId);
    return updated;
  }

  // ── Attachments ─────────────────────────────────────────────────────────
  // Step 1 of the presigned-PUT pattern: validate extension + declared
  // size, then hand back a presigned PUT URL. The client uploads directly
  // to storage; our API never sees the file bytes.
  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: SnagAttachmentUploadUrlDto) {
    await this.assertProjectBelongsToCompany(companyId, projectId);

    const ext = dto.filename.split('.').pop()?.toLowerCase() ?? '';
    if (!SNAG_ATTACHMENT_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `File type ".${ext}" is not supported. Allowed: ${[...SNAG_ATTACHMENT_ALLOWED_EXTENSIONS].join(', ')}.`,
      );
    }
    if (dto.sizeBytes > SNAG_ATTACHMENT_MAX_SIZE) {
      throw new BadRequestException(
        `File too large (${(dto.sizeBytes / 1024 / 1024).toFixed(1)} MB). Max: ${SNAG_ATTACHMENT_MAX_SIZE / 1024 / 1024} MB.`,
      );
    }

    const key = this.storage.generateKey(companyId, projectId, 'snag-items', dto.filename);
    const { uploadUrl } = await this.storage.getUploadUrl(key, 'application/octet-stream', dto.sizeBytes);
    return { uploadUrl, storageKey: key };
  }

  // Step 2: client already PUT the bytes to `storageKey` from step 1;
  // this registers it as a new snag_activities row. attachment_url stores
  // the storage key (not a raw presigned URL, which would expire), resolved
  // to a live presigned URL by getActivities() when needed.
  async addAttachment(companyId: string, projectId: string, snagId: string, userId: string, dto: AddSnagAttachmentDto) {
    // H-1 fix: projectId is now threaded through from the route and
    // checked via findOne (snag_item.project_id = projectId), not just
    // company_id; previously a user authorized for a different project
    // in the same company could attach a file to any snag item by guessing
    // its UUID.
    await this.findOne(companyId, projectId, snagId);

    // Real post-upload size enforcement: dto.sizeBytes was only ever
    // checked at upload-url time; it is not trusted for persistence.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['snag-items']);
    const actualSizeBytes = await this.storage.getObjectSize(dto.storageKey);
    if (actualSizeBytes === null) {
      throw new BadRequestException('Uploaded file not found in storage. Complete the upload before adding the attachment.');
    }
    if (actualSizeBytes > SNAG_ATTACHMENT_MAX_SIZE) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new BadRequestException(
        `Uploaded file (${(actualSizeBytes / 1024 / 1024).toFixed(1)} MB) exceeds the ${SNAG_ATTACHMENT_MAX_SIZE / 1024 / 1024} MB ` +
        'limit for an attachment. The upload has been rejected and removed.',
      );
    }

    return this.db.withTenant(companyId, async (sql) => {
      const [activity] = await sql`
        INSERT INTO snag_activities (
          snag_item_id, company_id, activity_type, content,
          attachment_url, attachment_name, attachment_size_bytes, performed_by
        ) VALUES (
          ${snagId}, ${companyId}, 'comment', ${dto.comment ?? `Attached file: ${dto.filename}`},
          ${dto.storageKey}, ${dto.filename}, ${actualSizeBytes}, ${userId}
        )
        RETURNING *
      `;
      await sql`UPDATE snag_items SET updated_at = NOW() WHERE id = ${snagId} AND company_id = ${companyId}`;
      return activity;
    });
  }

  // Same rationale as captures.service.ts's assertProjectBelongsToCompany;
  // snagging.controller.ts has no @RequireProjectPermission gate on the
  // attachment-upload-url route, unlike update/delete/forceStatus.
  private async assertProjectBelongsToCompany(companyId: string, projectId: string): Promise<void> {
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    if (!project) throw new NotFoundException(`Project ${projectId} not found.`);
  }
}
