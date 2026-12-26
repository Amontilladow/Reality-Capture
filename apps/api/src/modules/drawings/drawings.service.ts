import { Injectable, Logger, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { IssuesService } from '../issues/issues.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import type { CreateDrawingDto } from './dto/create-drawing.dto';
import type { LinkCaptureToDrawingDto } from './dto/link-capture.dto';
import type { CreatePinDto } from './dto/create-pin.dto';
import { deleteInBackground } from '../../common/storage/delete-in-background';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import type { DrawingVersionRow } from './drawing-version-row';

const DRAWING_MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

// Mirrors bim.service.ts's BIM_MODEL_ALLOWED_EXTENSIONS pattern; the
// signed Content-Type here is hardcoded to 'application/pdf' regardless of
// the actual file, so without an extension check a non-PDF file could be
// uploaded and registered as a drawing with no validation at all.
const DRAWING_ALLOWED_EXTENSIONS = new Set(['pdf']);

@Injectable()
export class DrawingsService {
  private readonly logger = new Logger(DrawingsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly issues: IssuesService,
    private readonly riskSync: RiskEntitySync,
  ) {}

  // All pins across every drawing in a project, for linking FROM the BIM
  // viewer side (pick an existing pin to attach to the element you're
  // looking at): the mirror image of ElementSearch, which lets you pick
  // an element from the pin side. getPins() is deliberately per-drawing;
  // this is project-wide since you don't know which drawing a pin lives on
  // when you're starting from an element instead.
  async searchProjectPins(companyId: string, projectId: string, search?: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT loc.id AS location_id, loc.name, loc.drawing_id, d.title AS drawing_title
      FROM locations loc
      JOIN drawings d ON d.id = loc.drawing_id
      WHERE d.project_id = ${projectId} AND loc.company_id = ${companyId} AND loc.archived_at IS NULL
        AND (${search ?? null}::text IS NULL OR loc.name ILIKE ${'%' + (search ?? '') + '%'})
      ORDER BY loc.created_at DESC
      LIMIT 50
    `);
  }

  async getUploadUrl(companyId: string, projectId: string, filename: string) {
    await assertProjectInCompany(this.db, companyId, projectId);
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    if (!DRAWING_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(`File type ".${ext}" is not supported. Allowed: PDF.`);
    }
    const key = this.storage.generateKey(companyId, projectId, 'drawings', filename);
    const url = await this.storage.getUploadUrl(key, 'application/pdf', DRAWING_MAX_SIZE_BYTES);
    return { ...url, storageKey: key };
  }

  async create(companyId: string, projectId: string, userId: string, dto: CreateDrawingDto) {
    await assertProjectInCompany(this.db, companyId, projectId);

    // Real post-upload size enforcement: this endpoint never had a
    // client-declared size to check in the first place (getUploadUrl()
    // above only takes a filename). This HEAD-based check against the
    // actual stored object is the only enforcement that exists.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['drawings']);
    await verifyUploadedSize(this.storage, dto.storageKey, DRAWING_MAX_SIZE_BYTES, { noun: 'file', before: 'registering the drawing', limitFor: 'a drawing' });

    const [drawing] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO drawings (
        company_id, project_id, level_id, location_id, title, drawing_number, revision,
        drawing_type, storage_key, width_px, height_px,
        scale_ratio, scale_px_per_m, is_current, uploaded_by, camera_map
      ) VALUES (
        ${companyId}, ${projectId}, ${dto.levelId ?? null}, ${dto.locationId ?? null}, ${dto.title},
        ${dto.drawingNumber ?? null}, ${dto.revision ?? null},
        ${dto.drawingType ?? null}, ${dto.storageKey},
        ${dto.widthPx ?? null}, ${dto.heightPx ?? null},
        ${dto.scaleRatio ?? null}, ${dto.scalePxPerM ?? null},
        true, ${userId}, ${dto.cameraMap ?? false}
      ) RETURNING *`);
    return drawing;
  }

  async findAll(companyId: string, projectId: string, levelId?: string) {
    // This query had no bound at all; a project with an unusually
    // large current-drawing set returned every row in one response. A real
    // paginated contract would mean changing this method's return shape and
    // every frontend caller, which is more than a safe/low-risk fix; a
    // generous LIMIT with no response-shape change is the bounded-risk
    // version; 500 current drawings in one project/level is already far
    // beyond any realistic usage seen in this codebase's other list sizes.
    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT d.*, u.first_name || ' ' || u.last_name AS uploaded_by_name,
        l.name AS level_name,
        COUNT(cdl.capture_id) AS linked_capture_count
      FROM drawings d
      LEFT JOIN users u ON u.id = d.uploaded_by
      LEFT JOIN levels l ON l.id = d.level_id
      LEFT JOIN capture_drawing_links cdl ON cdl.drawing_id = d.id
      WHERE d.project_id = ${projectId} AND d.company_id = ${companyId}
        AND d.is_current = true
        AND (${levelId ?? null}::uuid IS NULL OR d.level_id = ${levelId ?? null}::uuid)
      GROUP BY d.id, u.first_name, u.last_name, l.name
      ORDER BY l.name NULLS LAST, d.title
      LIMIT 500
    `);
    return rows;
  }

  // Every version row (current AND superseded) of every drawing in the
  // project, oldest first, trimmed to what the AI assistant's change-activity
  // summary needs (see modules/ai/drawing-activity.ts). findAll() can't serve
  // this: it returns only is_current rows, so revision history is invisible.
  // Same tenant + project scoping as findAll(); bounded like it, too.
  async getRevisionActivity(companyId: string, projectId: string): Promise<DrawingVersionRow[]> {
    return this.db.withTenant(companyId, sql => sql<DrawingVersionRow[]>`
      SELECT d.id, d.drawing_number, d.title, d.revision, d.created_at, l.name AS level_name
      FROM drawings d
      LEFT JOIN levels l ON l.id = d.level_id
      WHERE d.project_id = ${projectId} AND d.company_id = ${companyId}
      ORDER BY d.created_at ASC
      LIMIT 5000
    `);
  }

  // Scoped to the project: the drawing and its presigned download URL are only
  // returned when it belongs to this project.
  async findOne(companyId: string, projectId: string, drawingId: string) {
    const [drawing] = await this.db.withTenant(companyId, sql => sql`
      SELECT d.*,
        COALESCE(json_agg(DISTINCT jsonb_build_object(
          'id', cdl.id, 'captureId', cdl.capture_id,
          'posXNorm', cdl.pos_x_norm, 'posYNorm', cdl.pos_y_norm,
          'captureType', c.capture_type, 'capturedAt', c.captured_at,
          'phase', c.phase, 'title', c.title, 'status', c.status
        )) FILTER (WHERE cdl.id IS NOT NULL), '[]'::json) AS capture_links
      FROM drawings d
      LEFT JOIN capture_drawing_links cdl ON cdl.drawing_id = d.id
      LEFT JOIN captures c ON c.id = cdl.capture_id AND c.status = 'ready'
      WHERE d.id = ${drawingId} AND d.project_id = ${projectId} AND d.company_id = ${companyId}
      GROUP BY d.id
    `);
    if (!drawing) throw new NotFoundException('Drawing not found.');

    const url = await this.storage.getReadUrl(drawing.storageKey as string);
    return { ...drawing, downloadUrl: url };
  }

  // capture_drawing_links.drawing_id -> drawings(id) ON DELETE CASCADE
  // (migration 001) removes every capture-pin link on this drawing;
  // locations.drawing_id -> drawings(id) ON DELETE SET NULL (migration 005)
  // leaves any pin placed on it intact but unplaced, rather than destroying
  // the issue/snag/QAQC record it may still carry. Only the drawing's own
  // S3 objects (storage_key/thumbnail_key) need separate cleanup.
  async delete(companyId: string, projectId: string, drawingId: string): Promise<void> {
    const result = await this.db.withTenant(companyId, async (sql) => {
      const [drawing] = await sql<{ storageKey: string; thumbnailKey: string | null; levelId: string | null }[]>`
        SELECT storage_key, thumbnail_key, level_id FROM drawings WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
      `;
      if (!drawing) return { drawing, deleteResult: { count: 0 } };
      // A pin whose only place is this plan cannot outlive it (locations_has_a_place_check); deleting the plan
      // used to fail with a 500 for that reason. Empty pins go with the plan. A pin that holds records moves to
      // the plan's floor, and if the plan has no floor the delete is refused so nothing is silently lost.
      // Lock those pins before looking: a record being attached to one right now holds a lock on it, so this waits
      // for it and the check below then sees it, instead of deleting the pin and cascading the new link away.
      await sql`
        SELECT id FROM locations
        WHERE drawing_id = ${drawingId} AND company_id = ${companyId} AND level_id IS NULL AND element_id IS NULL
        FOR UPDATE
      `;
      const held = await sql<{ id: string; inUse: boolean }[]>`
        SELECT l.id, (
          EXISTS (SELECT 1 FROM captures x WHERE x.location_id = l.id)
          OR EXISTS (SELECT 1 FROM issues x WHERE x.location_id = l.id)
          OR EXISTS (SELECT 1 FROM snag_items x WHERE x.location_id = l.id)
          OR EXISTS (SELECT 1 FROM qaqc_records x WHERE x.location_id = l.id)
          OR EXISTS (SELECT 1 FROM timeline_entries x WHERE x.location_id = l.id)
          OR EXISTS (SELECT 1 FROM document_links x WHERE x.location_id = l.id)
        ) AS in_use
        FROM locations l
        WHERE l.drawing_id = ${drawingId} AND l.company_id = ${companyId}
          AND l.level_id IS NULL AND l.element_id IS NULL
      `;
      const inUse = held.filter((p) => p.inUse).map((p) => p.id);
      if (inUse.length > 0) {
        if (!drawing.levelId) {
          throw new ConflictException(
            `This floor plan cannot be deleted: ${inUse.length} pin(s) on it hold photos, issues, documents or other records, and the plan is not linked to a floor they could move to. Remove or reassign those records first.`,
          );
        }
        await sql`UPDATE locations SET level_id = ${drawing.levelId} WHERE id IN ${sql(inUse)} AND company_id = ${companyId}`;
      }
      const empty = held.filter((p) => !p.inUse).map((p) => p.id);
      if (empty.length > 0) await sql`DELETE FROM locations WHERE id IN ${sql(empty)} AND company_id = ${companyId}`;
      const deleteResult = await sql`
        DELETE FROM drawings WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
      `;
      return { drawing, deleteResult };
    });
    if (result.deleteResult.count === 0) throw new NotFoundException('Drawing not found.');

    const keys = [result.drawing?.storageKey, result.drawing?.thumbnailKey].filter((k): k is string => Boolean(k));
    void deleteInBackground(keys, k => this.storage.deleteIfExists(k), this.logger);
    await this.riskSync.remove(companyId, 'drawing', drawingId);
  }

  async bulkDelete(companyId: string, projectId: string, drawingIds: string[]): Promise<{ deleted: number; failed: number }> {
    let deleted = 0;
    let failed = 0;
    for (const id of drawingIds) {
      try {
        await this.delete(companyId, projectId, id);
        deleted++;
      } catch {
        failed++;
      }
    }
    return { deleted, failed };
  }

  // Deletes a pin (a `locations` row created as a drawing marker) scoped to
  // this exact drawing, so you can't delete a pin that belongs to a
  // different drawing by guessing its id. issues.location_id and
  // snag_items.location_id are both ON DELETE SET NULL (migrations 006,
  // 031) so an issue/snag placed here survives, just unplaced; a
  // qaqc_records row referencing it (migration 067, no ON DELETE clause)
  // blocks the delete with a FK violation instead, surfaced as a 400 rather
  // than silently corrupting data.
  async deletePin(companyId: string, projectId: string, drawingId: string, locationId: string): Promise<void> {
    await this.assertDrawingInProject(companyId, projectId, drawingId);
    try {
      const result = await this.db.withTenant(companyId, sql => sql`
        DELETE FROM locations WHERE id = ${locationId} AND drawing_id = ${drawingId} AND company_id = ${companyId}
      `);
      if (result.count === 0) throw new NotFoundException('Pin not found on this drawing.');
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new BadRequestException('This pin is still referenced by a QAQC record and cannot be deleted.');
    }
  }

  async linkCapture(companyId: string, projectId: string, drawingId: string, userId: string, dto: LinkCaptureToDrawingDto) {
    await this.assertDrawingInProject(companyId, projectId, drawingId);
    await this.assertCaptureInProject(companyId, projectId, dto.captureId);
    const [link] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO capture_drawing_links (capture_id, drawing_id, company_id, pos_x_norm, pos_y_norm, linked_by)
      VALUES (${dto.captureId}, ${drawingId}, ${companyId}, ${dto.posXNorm}, ${dto.posYNorm}, ${userId})
      ON CONFLICT (capture_id, drawing_id) DO UPDATE SET pos_x_norm = ${dto.posXNorm}, pos_y_norm = ${dto.posYNorm}
      RETURNING *
    `);
    return link;
  }

  async unlinkCapture(companyId: string, projectId: string, drawingId: string, captureId: string) {
    await this.assertDrawingInProject(companyId, projectId, drawingId);
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM capture_drawing_links
      WHERE drawing_id = ${drawingId} AND capture_id = ${captureId} AND company_id = ${companyId}
    `);
    if (result.count === 0) {
      throw new NotFoundException('That capture is not linked to this drawing.');
    }
    return { message: 'Capture unlinked from drawing.' };
  }

  // Return all capture pins for a floor plan; used by the web viewer
  async getFloorPlanData(companyId: string, projectId: string, drawingId: string) {
    const drawing = await this.findOne(companyId, projectId, drawingId);
    const pins = await this.db.withTenant(companyId, sql => sql`
      -- NUMERIC comes back from postgres as a string; cast so pins carry numbers.
      SELECT cdl.pos_x_norm::float8 AS pos_x_norm, cdl.pos_y_norm::float8 AS pos_y_norm,
             c.id AS capture_id, c.location_id, c.capture_type, c.captured_at, c.phase,
             c.title, c.compass_heading_deg,
             cr.storage_key AS thumbnail_key
      FROM capture_drawing_links cdl
      JOIN captures c ON c.id = cdl.capture_id AND c.status = 'ready'
      LEFT JOIN capture_renditions cr ON cr.capture_id = c.id AND cr.rendition_type = 'thumbnail_sm'
      WHERE cdl.drawing_id = ${drawingId} AND cdl.company_id = ${companyId}
      ORDER BY c.captured_at DESC
    `);

    const keys = pins.map(p => p.thumbnailKey as string).filter(Boolean);
    const urlMap = await this.storage.resolveUrls(keys);

    return {
      drawing,
      pins: pins.map(p => ({
        ...p,
        thumbnailUrl: p.thumbnailKey ? urlMap.get(p.thumbnailKey as string) : undefined,
      })),
    };
  }

  // ── Pins (place-first model; a pin is a Location that can exist before ──
  // any capture does; captures attach to it afterward via captures.location_id)

  async createPin(companyId: string, projectId: string, drawingId: string, userId: string, dto: CreatePinDto) {
    const [drawing] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, level_id, project_id FROM drawings WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!drawing) throw new NotFoundException('Drawing not found.');

    const purpose = dto.purpose ?? 'issue';

    const [pin] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO locations (company_id, level_id, name, drawing_id, pos_x_norm, pos_y_norm, page_number, created_via, pin_purpose)
      VALUES (
        ${companyId}, ${drawing.levelId ?? null}, ${dto.name ?? 'Untitled pin'},
        ${drawingId}, ${dto.posXNorm}, ${dto.posYNorm}, ${dto.pageNumber ?? 1}, 'floor_plan_tap', ${purpose}
      )
      RETURNING *
    `);

    if (purpose === 'camera_location') {
      await this.db.withTenant(companyId, sql => sql`UPDATE drawings SET camera_map = true WHERE id = ${drawingId} AND company_id = ${companyId}`);
    }

    // A 'camera_location' pin is a pure BuildLens/Captures marker; no
    // Issue, no 14-day deadline, no entry in the Issues list/KPIs. Every
    // other pin keeps the original behavior: an auto-created matching
    // Issue, linked via the existing issues.location_id relationship; an
    // Issue with location_id = a pin's location id is that pin's issue.
    // See createPinForElement()'s equivalent in bim.service.ts for the
    // BIM-viewer side of this (untouched, out of scope here).
    let linkedRecord: { type: 'issue'; id: string } | undefined;
    if (purpose === 'issue') {
      const issue = await this.issues.create(companyId, drawing.projectId as string, userId, {
        issueType: 'general',
        title: dto.name || 'Untitled pin',
        discipline: 'OTHER',
        deadline: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        locationId: pin.id as string,
        drawingId,
        posXNorm: dto.posXNorm,
        posYNorm: dto.posYNorm,
        assignedTo: dto.assignedTo,
      });
      linkedRecord = { type: 'issue', id: issue.id as string };
    }

    // Shaped to match getPins() below (locationId, captureCount, etc.) so the
    // frontend can treat a freshly-created pin identically to one from the list.
    return {
      locationId: pin.id as string,
      name: pin.name as string,
      description: (pin.description as string | null) ?? undefined,
      posXNorm: pin.posXNorm as number,
      posYNorm: pin.posYNorm as number,
      pageNumber: pin.pageNumber as number,
      createdVia: pin.createdVia as string,
      createdAt: pin.createdAt as string,
      captureCount: 0,
      assignedTo: purpose === 'issue' ? dto.assignedTo : undefined,
      linkedRecord,
      purpose,
    };
  }

  // Add an existing floor plan to Reality Capture's camera map (or take it off). The file is not copied.
  async setCameraMap(companyId: string, projectId: string, drawingId: string, cameraMap: boolean) {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      UPDATE drawings SET camera_map = ${cameraMap}
      WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    if (!row) throw new NotFoundException('Drawing not found.');
    return row;
  }

  // Pins for a drawing: one marker per place, not per photo. A place with
  // several photos attached still shows as a single pin with a capture count.
  async getPins(companyId: string, projectId: string, drawingId: string) {
    await this.assertDrawingInProject(companyId, projectId, drawingId);
    const pins = await this.db.withTenant(companyId, sql => sql`
      SELECT
        loc.id AS location_id, loc.name, loc.description, loc.pos_x_norm::float8 AS pos_x_norm, loc.pos_y_norm::float8 AS pos_y_norm,
        loc.page_number, loc.created_via, loc.created_at, loc.element_id, loc.pin_purpose,
        be.ifc_name AS element_name, be.ifc_type AS element_ifc_type,
        be.ifc_guid AS element_guid, be.model_id AS element_model_id,
        COUNT(c.id) AS capture_count,
        MAX(c.captured_at) AS latest_captured_at,
        (ARRAY_AGG(cr.storage_key ORDER BY c.captured_at DESC)
          FILTER (WHERE cr.storage_key IS NOT NULL))[1] AS thumbnail_key,
        (ARRAY_AGG(c.compass_heading_deg ORDER BY c.captured_at DESC)
          FILTER (WHERE c.compass_heading_deg IS NOT NULL))[1] AS compass_heading_deg,
        (SELECT iss.id FROM issues iss WHERE iss.location_id = loc.id ORDER BY iss.created_at ASC LIMIT 1) AS linked_issue_id,
        (SELECT iss.assigned_to FROM issues iss WHERE iss.location_id = loc.id ORDER BY iss.created_at ASC LIMIT 1) AS linked_issue_assigned_to,
        (SELECT sg.id FROM snag_items sg WHERE sg.location_id = loc.id ORDER BY sg.created_at ASC LIMIT 1) AS linked_snag_id,
        (SELECT sg.assigned_to FROM snag_items sg WHERE sg.location_id = loc.id ORDER BY sg.created_at ASC LIMIT 1) AS linked_snag_assigned_to
      FROM locations loc
      LEFT JOIN captures c ON c.location_id = loc.id AND c.status = 'ready'
      LEFT JOIN capture_renditions cr ON cr.capture_id = c.id AND cr.rendition_type = 'thumbnail_sm'
      LEFT JOIN bim_elements be ON be.id = loc.element_id
      WHERE loc.drawing_id = ${drawingId} AND loc.company_id = ${companyId} AND loc.archived_at IS NULL
      GROUP BY loc.id, be.ifc_name, be.ifc_type, be.ifc_guid, be.model_id
      ORDER BY loc.created_at DESC
    `);

    const keys = pins.map(p => p.thumbnailKey as string).filter(Boolean);
    const urlMap = await this.storage.resolveUrls(keys);

    return pins.map(p => ({
      ...p,
      purpose: p.pinPurpose as 'issue' | 'camera_location',
      thumbnailUrl: p.thumbnailKey ? urlMap.get(p.thumbnailKey as string) : undefined,
      linkedRecord: p.linkedIssueId
        ? { type: 'issue', id: p.linkedIssueId }
        : p.linkedSnagId
          ? { type: 'snag', id: p.linkedSnagId }
          : null,
      // Same "issue takes precedence over snag" pairing as linkedRecord above;
      // a pin converted to a snag no longer has a live issue assignee to
      // prefer instead.
      assignedTo: p.linkedIssueId ? p.linkedIssueAssignedTo : p.linkedSnagAssignedTo,
    }));
  }

  // Ownership check for routes that do not otherwise read the drawing row.
  private async assertDrawingInProject(companyId: string, projectId: string, drawingId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM drawings WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException('Drawing not found.');
  }

  // A pinned capture must belong to this project (captures carries project_id).
  private async assertCaptureInProject(companyId: string, projectId: string, captureId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException('Capture not found.');
  }

}