import {
  Injectable, NotFoundException, ForbiddenException,
  BadRequestException, Logger,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { TenancyService } from '../tenancy/tenancy.service';
import { AiClientService } from '../ai-client/ai-client.service';
import type { UploadUrlDto } from './dto/upload-url.dto';
import type { RegisterCaptureDto } from './dto/register-capture.dto';
import type { UpdateCaptureDto } from './dto/update-capture.dto';
import type { CreateHotspotDto } from './dto/create-hotspot.dto';
import type { SyncCapturesDto } from './dto/sync-captures.dto';
import type { PaginationQuery } from '@engineeringos/types';
import { deleteInBackground } from '../../common/storage/delete-in-background';

// Max file sizes
const MAX_SIZE_360   = 100 * 1024 * 1024; // 100 MB
const MAX_SIZE_PHOTO =  20 * 1024 * 1024; //  20 MB
const MAX_SIZE_VIDEO = 500 * 1024 * 1024; // 500 MB

const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp',
  'video/mp4', 'video/quicktime',
]);

@Injectable()
export class CapturesService {
  private readonly logger = new Logger(CapturesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly tenancy: TenancyService,
    private readonly aiClient: AiClientService,
    @InjectQueue('image-processing') private readonly queue: Queue,
  ) {}

  // ── Get presigned upload URL ──────────────────────────────────────────────
  // Client uploads directly to S3; our API never handles the binary data.
  // On completion, client calls registerCapture() to create the DB record.
  async getUploadUrl(companyId: string, projectId: string, dto: UploadUrlDto) {
    await this.assertProjectBelongsToCompany(companyId, projectId);

    // Validate file type
    if (!ALLOWED_MIME.has(dto.mimeType)) {
      throw new BadRequestException(`File type ${dto.mimeType} is not supported. Allowed: JPEG, PNG, WebP, MP4, MOV.`);
    }

    // Validate file size
    const maxSize = this.maxSizeForCaptureType(dto.captureType);

    if (dto.sizeBytes > maxSize) {
      throw new BadRequestException(
        `File too large (${(dto.sizeBytes / 1024 / 1024).toFixed(1)} MB). Max for ${dto.captureType}: ${maxSize / 1024 / 1024} MB.`
      );
    }

    // Check storage quota
    const limitCheck = await this.checkStorageLimit(companyId, dto.sizeBytes);
    if (!limitCheck.allowed) throw new ForbiddenException(limitCheck.reason);

    const key = this.storage.generateKey(companyId, projectId, 'captures', dto.filename);
    const { uploadUrl } = await this.storage.getUploadUrl(key, dto.mimeType, dto.sizeBytes);

    return {
      uploadUrl,
      storageKey: key,
      expiresIn: 900, // 15 minutes to complete the upload
    };
  }

  // ── Register capture after upload ─────────────────────────────────────────
  async register(companyId: string, projectId: string, userId: string, dto: RegisterCaptureDto) {
    await this.assertProjectBelongsToCompany(companyId, projectId);

    // The presigned PUT this app hands out has no enforced size limit (see
    // StorageService.getUploadUrl's comment): a client can declare one
    // size at upload-url time and then upload a larger file. This is the
    // real enforcement: a HEAD request against the object actually sitting
    // in storage, checked against the same per-type limit, before this
    // capture is ever registered or queued for processing. A client-reported
    // dto.originalSizeBytes is never trusted for the DB row below; the
    // verified size from storage is used instead.
    const maxSize = this.maxSizeForCaptureType(dto.captureType);
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['captures']);
    const actualSizeBytes = await this.storage.getObjectSize(dto.storageKey);
    if (actualSizeBytes === null) {
      throw new BadRequestException('Uploaded file not found in storage. Complete the upload before registering the capture.');
    }
    if (actualSizeBytes > maxSize) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new BadRequestException(
        `Uploaded file (${(actualSizeBytes / 1024 / 1024).toFixed(1)} MB) exceeds the limit for ` +
        `${dto.captureType} (${maxSize / 1024 / 1024} MB). The upload has been rejected and removed.`,
      );
    }

    // Validate location belongs to this project if provided. A location
    // reaches a project either via the building hierarchy (level_id) or,
    // for a pin created directly on a drawing, via drawing_id; it may
    // have one, the other, or both, but never neither (enforced by the
    // locations_has_a_place_check constraint).
    const locationId = dto.locationId;
    if (locationId) {
      const [loc] = await this.db.withTenant(companyId, sql => sql`
        SELECT l.id FROM locations l
        LEFT JOIN levels lv ON lv.id = l.level_id
        LEFT JOIN buildings b ON b.id = lv.building_id
        LEFT JOIN drawings d ON d.id = l.drawing_id
        WHERE l.id = ${locationId}
          AND (b.project_id = ${projectId} OR d.project_id = ${projectId})
      `);
      if (!loc) throw new BadRequestException('Location does not belong to this project.');
    }

    // Re-check the quota against the verified size, not whatever the client
    // declared at upload-url time; a client that under-declared to slip
    // past that earlier check must not still get to consume real quota.
    const limitCheck = await this.checkStorageLimit(companyId, actualSizeBytes);
    if (!limitCheck.allowed) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new ForbiddenException(limitCheck.reason);
    }

    // withTenant required: captures carries the tenant_isolation RLS policy;
    // a plain this.db.query() never sets app.current_company_id, so this INSERT
    // would be rejected outright under any DB role that isn't the table owner/a superuser.
    const [capture] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO captures (
        company_id, project_id, location_id, captured_by,
        capture_type, phase, title, description, tags,
        captured_at, original_key, original_size_bytes, original_mime_type,
        original_width_px, original_height_px,
        gps_lat, gps_lng, gps_accuracy_m, compass_heading_deg,
        status
      ) VALUES (
        ${companyId}, ${projectId}, ${dto.locationId ?? null}, ${userId},
        ${dto.captureType}, ${dto.phase ?? null}, ${dto.title ?? null},
        ${dto.description ?? null}, ${dto.tags ? JSON.stringify(dto.tags) : '{}'},
        ${dto.capturedAt}, ${dto.storageKey}, ${actualSizeBytes},
        ${dto.originalMimeType}, ${dto.originalWidthPx ?? null}, ${dto.originalHeightPx ?? null},
        ${dto.gpsLat ?? null}, ${dto.gpsLng ?? null},
        ${dto.gpsAccuracyM ?? null}, ${dto.compassHeadingDeg ?? null},
        'processing'
      )
      RETURNING *
    `);

    // Update company storage usage: the verified size, not the client's declared one.
    await this.tenancy.incrementStorage(companyId, actualSizeBytes);

    // Queue image processing: thumbnail, preview, metadata extraction
    await this.queue.add('process-capture', {
      captureId: capture.id,
      companyId,
      projectId,
      storageKey: dto.storageKey,
      mimeType: dto.originalMimeType,
      captureType: dto.captureType,
    }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      // Phase 7: was `false` (keep forever): the only Bull queue in this
      // codebase without a bound on failed-job retention (ifc-processing and
      // webhook-delivery both cap at 100). On a free-tier Redis plan,
      // permanently-failed jobs (corrupted uploads, unsupported formats)
      // accumulated indefinitely. 100 matches the other two queues' convention.
      removeOnFail: 100,
    });

    this.logger.log(`Capture ${capture.id as string} registered, queued for processing`);

    // Make the capture searchable via AI search/assistant. Fire-and-forget;
    // never blocks or fails the upload response if the AI service is down.
    this.aiClient.ingestCapture({
      id: capture.id as string,
      companyId,
      projectId,
      title: capture.title as string | null,
      description: capture.description as string | null,
      captureType: capture.captureType as string,
      phase: capture.phase as string | null,
      capturedAt: (capture.capturedAt as Date)?.toISOString?.() ?? (capture.capturedAt as string),
    });

    return capture;
  }

  // ── List captures ─────────────────────────────────────────────────────────
  async findAll(companyId: string, projectId: string, query: PaginationQuery & {
    locationId?: string;
    levelId?: string;
    buildingId?: string;
    phase?: string;
    captureType?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;

    const rows = await this.db.withTenant(companyId, sql => {
      // Validate against the two known values before handing this to the
      // query builder; query.sortOrder is client-controlled, so it must
      // never be interpolated into the SQL as a raw string. Composing a
      // `sql` fragment (postgres.js's safe idiom for a dynamic-but-bounded
      // ORDER BY direction) keeps this injection-proof while still letting
      // the caller flip it; defaults to DESC to preserve the endpoint's
      // existing behavior.
      const orderDirection = query.sortOrder === 'asc' ? sql`ASC` : sql`DESC`;

      return sql`
      SELECT
        c.*,
        u.first_name || ' ' || u.last_name AS captured_by_name,
        loc.name AS location_name,
        lvl.name AS level_name,
        bld.name AS building_name,
        COALESCE(json_agg(
          json_build_object(
            'type', cr.rendition_type,
            'key',  cr.storage_key
          )
        ) FILTER (WHERE cr.id IS NOT NULL), '[]'::json) AS renditions,
        COUNT(*) OVER() AS full_count
      FROM captures c
      LEFT JOIN users u ON u.id = c.captured_by
      LEFT JOIN locations loc ON loc.id = c.location_id
      LEFT JOIN levels lvl ON lvl.id = loc.level_id
      LEFT JOIN buildings bld ON bld.id = lvl.building_id
      LEFT JOIN capture_renditions cr ON cr.capture_id = c.id
      WHERE c.project_id = ${projectId}
        AND c.company_id = ${companyId}
        AND (${query.locationId ?? null}::uuid IS NULL OR c.location_id = ${query.locationId ?? null})
        AND (${query.levelId ?? null}::uuid IS NULL OR loc.level_id = ${query.levelId ?? null})
        AND (${query.buildingId ?? null}::uuid IS NULL OR lvl.building_id = ${query.buildingId ?? null})
        AND (${query.phase ?? null}::text IS NULL OR c.phase = ${query.phase ?? null})
        AND (${query.captureType ?? null}::text IS NULL OR c.capture_type = ${query.captureType ?? null})
        AND (${query.status ?? null}::text IS NULL OR c.status = ${query.status ?? null})
        AND (${query.dateFrom ?? null}::timestamptz IS NULL OR c.captured_at >= ${query.dateFrom ?? null}::timestamptz)
        AND (${query.dateTo ?? null}::timestamptz IS NULL OR c.captured_at <= ${query.dateTo ?? null}::timestamptz)
        AND (${query.search ?? null}::text IS NULL OR
          to_tsvector('english', coalesce(c.title,'') || ' ' || coalesce(c.description,''))
          @@ plainto_tsquery('english', ${query.search ?? null}))
      GROUP BY c.id, u.first_name, u.last_name, loc.name, lvl.name, bld.name
      ORDER BY c.captured_at ${orderDirection}
      LIMIT ${perPage} OFFSET ${offset}
    `;
    });

    // Resolve presigned URLs for renditions and originals (fallback when no rendition exists yet)
    const allKeys: string[] = [];
    rows.forEach(row => {
      const rends = row.renditions as Array<{ type: string; key: string }> | null;
      if (rends) rends.forEach(r => allKeys.push(r.key));
      if (row.originalKey) allKeys.push(row.originalKey as string);
    });

    const urlMap = await this.storage.resolveUrls(allKeys);

    const data = rows.map(row => {
      const rends = row.renditions as Array<{ type: string; key: string }> | null;
      const originalUrl = urlMap.get(row.originalKey as string);
      return {
        ...row,
        renditions: rends?.map(r => ({ ...r, url: urlMap.get(r.key) })),
        thumbnailUrl: (rends?.find(r => r.type === 'thumbnail_sm') ? urlMap.get(rends.find(r => r.type === 'thumbnail_sm')!.key) : undefined) ?? originalUrl,
        previewUrl: (rends?.find(r => r.type === 'preview') ? urlMap.get(rends.find(r => r.type === 'preview')!.key) : undefined) ?? originalUrl,
      };
    });

    return this.db.paginate(data, page, perPage);
  }

  // ── Get single capture with full detail ───────────────────────────────────
  async findOne(companyId: string, projectId: string, captureId: string) {
    const [capture] = await this.db.withTenant(companyId, sql => sql`
      SELECT
        c.*,
        u.first_name || ' ' || u.last_name AS captured_by_name,
        u.avatar_url AS captured_by_avatar,
        loc.name AS location_name,
        lvl.name AS level_name,
        bld.name AS building_name,
        COALESCE(json_agg(DISTINCT jsonb_build_object(
          'id', cr.id, 'type', cr.rendition_type,
          'key', cr.storage_key, 'widthPx', cr.width_px, 'heightPx', cr.height_px
        )) FILTER (WHERE cr.id IS NOT NULL), '[]'::json) AS renditions,
        COALESCE(json_agg(DISTINCT jsonb_build_object(
          'id', h.id, 'type', h.hotspot_type, 'label', h.label,
          'yawDeg', h.yaw_deg, 'pitchDeg', h.pitch_deg,
          'targetCaptureId', h.target_capture_id, 'iconName', h.icon_name, 'color', h.color
        )) FILTER (WHERE h.id IS NOT NULL), '[]'::json) AS hotspots
      FROM captures c
      LEFT JOIN users u ON u.id = c.captured_by
      LEFT JOIN locations loc ON loc.id = c.location_id
      LEFT JOIN levels lvl ON lvl.id = loc.level_id
      LEFT JOIN buildings bld ON bld.id = lvl.building_id
      LEFT JOIN capture_renditions cr ON cr.capture_id = c.id
      LEFT JOIN hotspots h ON h.source_capture_id = c.id
      WHERE c.id = ${captureId} AND c.project_id = ${projectId} AND c.company_id = ${companyId}
      GROUP BY c.id, u.first_name, u.last_name, u.avatar_url, loc.name, lvl.name, bld.name
    `);

    if (!capture) throw new NotFoundException(`Capture ${captureId} not found.`);

    // Resolve URLs
    const rends = capture.renditions as Array<{ key: string; type: string }> | null;
    const keys  = rends?.map(r => r.key) ?? [];
    keys.push(capture.originalKey as string);
    const urlMap = await this.storage.resolveUrls(keys);

    return {
      ...capture,
      originalUrl: urlMap.get(capture.originalKey as string),
      renditions: rends?.map(r => ({ ...r, url: urlMap.get(r.key) })),
      thumbnailUrl: (rends?.find(r => r.type === 'thumbnail_sm') ? urlMap.get(rends.find(r => r.type === 'thumbnail_sm')!.key) : undefined) ?? urlMap.get(capture.originalKey as string),
      previewUrl: (rends?.find(r => r.type === 'preview') ? urlMap.get(rends.find(r => r.type === 'preview')!.key) : undefined) ?? urlMap.get(capture.originalKey as string),
    };
  }

  // ── Update capture metadata ───────────────────────────────────────────────
  async update(companyId: string, projectId: string, captureId: string, dto: UpdateCaptureDto) {
    await this.findOne(companyId, projectId, captureId);
    // H-1 follow-up: create() validates locationId against this project
    // (see its own comment above) but update() never did; a user
    // authorized for Project A could re-point a Project A capture's
    // location_id at Project B's location by supplying its id.
    if (dto.locationId) {
      const [loc] = await this.db.withTenant(companyId, sql => sql`
        SELECT l.id FROM locations l
        LEFT JOIN levels lv ON lv.id = l.level_id
        LEFT JOIN buildings b ON b.id = lv.building_id
        LEFT JOIN drawings d ON d.id = l.drawing_id
        WHERE l.id = ${dto.locationId ?? null}
          AND (b.project_id = ${projectId} OR d.project_id = ${projectId})
      `);
      if (!loc) throw new BadRequestException('Location does not belong to this project.');
    }
    // withTenant required: captures carries the tenant_isolation RLS policy;
    // a plain this.db.query() never sets app.current_company_id, so this UPDATE
    // would silently match 0 rows under any DB role that isn't the table owner/a superuser.
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE captures SET
        title       = COALESCE(${dto.title ?? null}, title),
        description = COALESCE(${dto.description ?? null}, description),
        phase       = COALESCE(${dto.phase ?? null}, phase),
        tags        = COALESCE(${dto.tags ? JSON.stringify(dto.tags) : null}::text[], tags),
        location_id = COALESCE(${dto.locationId ?? null}, location_id),
        captured_at = COALESCE(${dto.capturedAt ?? null}::timestamptz, captured_at),
        updated_at  = NOW()
      WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);
    return updated;
  }

  // ── Delete capture ────────────────────────────────────────────────────────
  async delete(companyId: string, projectId: string, captureId: string) {
    const capture = await this.findOne(companyId, projectId, captureId);

    // withTenant required: capture_renditions and captures both carry the tenant_isolation
    // RLS policy. A plain this.db.query() never sets app.current_company_id, so under any DB
    // role that isn't the table owner/a superuser the renditions SELECT would see no rows
    // (skipping storage cleanup for renditions; an S3 leak) and the DELETE would silently
    // match 0 rows (reporting success while the capture row stays in the DB forever).
    const result = await this.db.withTenant(companyId, async (sql) => {
      // Get all storage keys (original + renditions) for cleanup
      const renditions = await sql`
        SELECT storage_key FROM capture_renditions WHERE capture_id = ${captureId} AND company_id = ${companyId}
      `;

      // Delete DB record (cascades to renditions, hotspots, links)
      const deleteResult = await sql`
        DELETE FROM captures WHERE id = ${captureId} AND company_id = ${companyId}
      `;

      return { renditions, deleteResult };
    });

    if (result.deleteResult.count === 0) {
      throw new NotFoundException(`Capture ${captureId} not found.`);
    }
    const renditions = result.renditions;

    // Clean up storage (fire-and-forget; don't fail delete if storage cleanup fails)
    const captureRow = capture as unknown as { originalKey: string; originalSizeBytes: number };
    const keys = [
      captureRow.originalKey,
      ...renditions.map(r => r.storageKey as string),
    ];
    void deleteInBackground(keys, k => this.storage.delete(k), this.logger);

    // Update storage usage
    await this.tenancy.decrementStorage(companyId, captureRow.originalSizeBytes);

    return { message: 'Capture deleted.' };
  }

  // Loops the single-item delete() above so storage cleanup and the
  // storage-usage decrement happen for every capture exactly as they would
  // one at a time; one bad id (already gone, wrong project) is skipped
  // rather than failing the whole batch.
  async bulkDelete(companyId: string, projectId: string, captureIds: string[]) {
    let deleted = 0;
    let failed = 0;
    for (const id of captureIds) {
      try {
        await this.delete(companyId, projectId, id);
        deleted++;
      } catch {
        failed++;
      }
    }
    return { deleted, failed };
  }

  // Lightweight existence+ownership check for a referenced capture id that
  // isn't the route's own :id (e.g. a hotspot's targetCaptureId): mirrors
  // findOne()'s own project_id/company_id scoping without its full join.
  private async assertCaptureInProject(companyId: string, projectId: string, captureId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException(`Capture ${captureId} not found.`);
  }

  // ── Hotspots ──────────────────────────────────────────────────────────────
  async createHotspot(companyId: string, projectId: string, captureId: string, userId: string, dto: CreateHotspotDto) {
    // H-1 fix: this previously had no existence/ownership check at all for
    // captureId; findOne() both confirms the capture exists and that it
    // belongs to the project named in the URL (project_id = projectId AND
    // company_id = companyId), the same boundary used throughout the rest
    // of this codebase for sub-resource routes.
    await this.findOne(companyId, projectId, captureId);
    // H-1 follow-up: the optional targetCaptureId (the capture a 360 hotspot
    // navigates to) was never checked; a user authorized for Project A
    // could point a hotspot at Project B's capture by supplying its id.
    if (dto.targetCaptureId) await this.assertCaptureInProject(companyId, projectId, dto.targetCaptureId);
    // withTenant required: hotspots carries the tenant_isolation RLS policy;
    // a plain this.db.query() never sets app.current_company_id, so this INSERT
    // would be rejected outright under any DB role that isn't the table owner/a superuser.
    const [hotspot] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO hotspots (
        source_capture_id, target_capture_id, company_id,
        hotspot_type, label, content, yaw_deg, pitch_deg,
        icon_name, color, created_by
      ) VALUES (
        ${captureId}, ${dto.targetCaptureId ?? null}, ${companyId},
        ${dto.hotspotType}, ${dto.label ?? null}, ${dto.content ?? null},
        ${dto.yawDeg}, ${dto.pitchDeg},
        ${dto.iconName ?? null}, ${dto.color ?? null}, ${userId}
      )
      RETURNING *
    `);
    return hotspot;
  }

  async updateHotspot(companyId: string, projectId: string, captureId: string, hotspotId: string, dto: Partial<CreateHotspotDto>) {
    // H-1 fix: see createHotspot()'s identical comment above.
    await this.findOne(companyId, projectId, captureId);
    // H-1 follow-up: see createHotspot()'s identical targetCaptureId comment above.
    if (dto.targetCaptureId) await this.assertCaptureInProject(companyId, projectId, dto.targetCaptureId);
    // withTenant required: hotspots carries the tenant_isolation RLS policy;
    // a plain this.db.query() never sets app.current_company_id, so this UPDATE
    // would silently match 0 rows under any DB role that isn't the table owner/a superuser.
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE hotspots SET
        label            = COALESCE(${dto.label ?? null}, label),
        content          = COALESCE(${dto.content ?? null}, content),
        yaw_deg          = COALESCE(${dto.yawDeg ?? null}, yaw_deg),
        pitch_deg        = COALESCE(${dto.pitchDeg ?? null}, pitch_deg),
        target_capture_id = COALESCE(${dto.targetCaptureId ?? null}, target_capture_id)
      WHERE id = ${hotspotId} AND source_capture_id = ${captureId} AND company_id = ${companyId}
      RETURNING *
    `);
    if (!updated) throw new NotFoundException('Hotspot not found.');
    return updated;
  }

  async deleteHotspot(companyId: string, projectId: string, captureId: string, hotspotId: string) {
    // H-1 fix: see createHotspot()'s identical comment above.
    await this.findOne(companyId, projectId, captureId);
    // withTenant required: hotspots carries the tenant_isolation RLS policy;
    // a plain this.db.query() never sets app.current_company_id, so this DELETE
    // would silently match 0 rows under any DB role that isn't the table owner/a superuser.
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM hotspots
      WHERE id = ${hotspotId} AND source_capture_id = ${captureId} AND company_id = ${companyId}
    `);
    if (result.count === 0) {
      throw new NotFoundException('Hotspot not found.');
    }
    return { message: 'Hotspot deleted.' };
  }

  // ── Mobile batch sync ─────────────────────────────────────────────────────
  // Processes captures queued offline on the mobile app.
  // Idempotency key prevents duplicates if the sync request is retried.
  async syncFromMobile(companyId: string, projectId: string, userId: string, dto: SyncCapturesDto) {
    const results: Array<{ idempotencyKey: string; captureId: string | null; status: string; error?: string }> = [];

    for (const item of dto.captures) {
      try {
        // Check if already processed (idempotency)
        // withTenant required; captures carries the tenant_isolation RLS policy;
        // a plain this.db.query() never sets app.current_company_id, so this SELECT
        // would see no rows under any DB role that isn't the table owner/a superuser.
        const [existing] = await this.db.withTenant(companyId, sql => sql`
          SELECT id FROM captures
          WHERE company_id = ${companyId}
            AND original_key = ${item.storageKey}
            AND captured_by = ${userId}
        `);

        if (existing) {
          results.push({ idempotencyKey: item.idempotencyKey, captureId: existing.id as string, status: 'already_processed' });
          continue;
        }

        const capture = await this.register(companyId, projectId, userId, {
          storageKey: item.storageKey,
          originalSizeBytes: item.originalSizeBytes,
          originalMimeType: item.originalMimeType,
          captureType: item.captureType,
          capturedAt: item.capturedAt,
          locationId: item.locationId,
          phase: item.phase,
          title: item.title,
          description: item.description,
          gpsLat: item.gpsLat,
          gpsLng: item.gpsLng,
          gpsAccuracyM: item.gpsAccuracyM,
          compassHeadingDeg: item.compassHeadingDeg,
        });

        results.push({ idempotencyKey: item.idempotencyKey, captureId: capture.id as string, status: 'created' });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        results.push({ idempotencyKey: item.idempotencyKey, captureId: null, status: 'failed', error: msg });
        this.logger.error(`Sync failed for key ${item.idempotencyKey}`, error);
      }
    }

    const created = results.filter(r => r.status === 'created').length;
    const failed  = results.filter(r => r.status === 'failed').length;

    return { results, summary: { total: dto.captures.length, created, failed, skipped: dto.captures.length - created - failed } };
  }

  // ── Viewer data; all captures at a location for walkthrough ─────────────
  async getViewerData(companyId: string, projectId: string, locationId: string) {
    const captures = await this.db.withTenant(companyId, sql => sql`
      SELECT c.id, c.capture_type, c.captured_at, c.phase, c.title,
             c.compass_heading_deg, c.original_key,
             cp.scene_x, cp.scene_y, cp.scene_z, cp.plan_x, cp.plan_y, cp.yaw_deg,
             cr_thumb.storage_key AS thumbnail_key,
             cr_prev.storage_key  AS preview_key,
             COALESCE(json_agg(DISTINCT jsonb_build_object(
               'id', h.id, 'type', h.hotspot_type, 'label', h.label,
               'yawDeg', h.yaw_deg, 'pitchDeg', h.pitch_deg,
               'targetCaptureId', h.target_capture_id, 'iconName', h.icon_name
             )) FILTER (WHERE h.id IS NOT NULL), '[]'::json) AS hotspots
      FROM captures c
      LEFT JOIN capture_points cp ON cp.capture_id = c.id
      LEFT JOIN capture_renditions cr_thumb ON cr_thumb.capture_id = c.id AND cr_thumb.rendition_type = 'thumbnail_sm'
      LEFT JOIN capture_renditions cr_prev  ON cr_prev.capture_id  = c.id AND cr_prev.rendition_type  = 'preview'
      LEFT JOIN hotspots h ON h.source_capture_id = c.id
      WHERE c.location_id = ${locationId}
        AND c.project_id = ${projectId}
        AND c.company_id = ${companyId}
        AND c.status = 'ready'
      GROUP BY c.id, cp.scene_x, cp.scene_y, cp.scene_z, cp.plan_x, cp.plan_y, cp.yaw_deg,
               cr_thumb.storage_key, cr_prev.storage_key
      ORDER BY c.captured_at DESC
    `);

    const keys = captures.flatMap(c => [c.thumbnailKey, c.previewKey, c.originalKey].filter(Boolean)) as string[];
    const urlMap = await this.storage.resolveUrls(keys);

    return captures.map(c => ({
      ...c,
      thumbnailUrl: (c.thumbnailKey ? urlMap.get(c.thumbnailKey as string) : undefined) ?? urlMap.get(c.originalKey as string),
      previewUrl:   (c.previewKey   ? urlMap.get(c.previewKey as string)   : undefined) ?? urlMap.get(c.originalKey as string),
    }));
  }

  // ── Private helpers ───────────────────────────────────────────────────────
  private maxSizeForCaptureType(captureType: string): number {
    return captureType === 'photo_360' ? MAX_SIZE_360
      : captureType === 'video' ? MAX_SIZE_VIDEO
      : MAX_SIZE_PHOTO;
  }

  // Every capture-upload entry point takes a client-supplied projectId with
  // no route-level guard verifying it belongs to the caller's company (see
  // captures.controller.ts; unlike issues/rfis/snagging, nothing here is
  // gated by @RequireProjectPermission). Without this, a request naming a
  // foreign project's id would still insert a row (with the caller's own,
  // correct company_id) that's an orphan under neither company's queries;
  // not a cross-tenant data leak, but a real "upload against a project you
  // have no relationship to" gap. This is deliberately just a company-
  // ownership check, not a permission grant check: it must not change who is
  // otherwise allowed to upload into a project they legitimately belong to.
  private async assertProjectBelongsToCompany(companyId: string, projectId: string): Promise<void> {
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    if (!project) throw new NotFoundException(`Project ${projectId} not found.`);
  }

  private async checkStorageLimit(companyId: string, additionalBytes: number): Promise<{ allowed: boolean; reason?: string }> {
    // HIGH SEVERITY: withTenant required. companies and company_subscriptions both
    // carry the tenant_isolation RLS policy; a plain this.db.query() never sets
    // app.current_company_id, so under any DB role that isn't the table owner/a superuser
    // this SELECT always returns undefined, meaning checkStorageLimit always returns
    // {allowed:false, reason:'Company not found.'}; every single capture upload is
    // currently blocked in production.
    const [data] = await this.db.withTenant(companyId, sql => sql`
      SELECT c.storage_used_bytes,
             COALESCE(cs.custom_storage_bytes, sp.max_storage_bytes) AS max_bytes
      FROM companies c
      LEFT JOIN company_subscriptions cs ON cs.company_id = c.id
      LEFT JOIN subscription_plans sp ON sp.id = cs.plan_id
      WHERE c.id = ${companyId}
    `);
    if (!data) return { allowed: false, reason: 'Company not found.' };
    if (data.maxBytes === null) return { allowed: true }; // unlimited
    if (Number(data.storageUsedBytes) + additionalBytes > Number(data.maxBytes)) {
      return { allowed: false, reason: 'Storage limit reached. Delete captures or upgrade your plan.' };
    }
    return { allowed: true };
  }
}