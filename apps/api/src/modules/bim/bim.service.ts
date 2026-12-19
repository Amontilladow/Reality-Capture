import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { IssuesService } from '../issues/issues.service';
import type { PaginationQuery, IfcParseJobData } from '@engineeringos/types';
import { IFC_PROCESSING_QUEUE, IFC_PARSE_JOB_NAME } from '@engineeringos/types';

// apps/ifc-service's processor assumes IFC SPF syntax unconditionally;
// there is no NWD/RVT parsing path, so those are not accepted for upload
// even though bim_models.format historically allowed them as column values
// (see register-bim-model.dto.ts). Restricting the upload itself, not just
// the registration DTO, closes the actual gap: today ANY filename is
// accepted here with zero server-side check.
const BIM_MODEL_ALLOWED_EXTENSIONS = new Set(['ifc']);
const BIM_MODEL_MAX_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB

@Injectable()
export class BimService {
  private readonly logger = new Logger(BimService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly issues: IssuesService,
    @InjectQueue(IFC_PROCESSING_QUEUE) private readonly ifcQueue: Queue<IfcParseJobData>,
  ) {}

  // ── BIM Models ────────────────────────────────────────────────────────────
  async getModels(companyId: string, projectId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT m.*, u.first_name || ' ' || u.last_name AS uploaded_by_name,
        COUNT(e.id) AS element_count
      FROM bim_models m
      LEFT JOIN users u ON u.id = m.uploaded_by
      LEFT JOIN bim_elements e ON e.model_id = m.id
      WHERE m.project_id = ${projectId} AND m.company_id = ${companyId}
      GROUP BY m.id, u.first_name, u.last_name
      ORDER BY m.created_at DESC
    `);
  }

  async getModelUploadUrl(companyId: string, projectId: string, filename: string) {
    await this.assertProjectBelongsToCompany(companyId, projectId);

    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    if (!BIM_MODEL_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `File type ".${ext}" is not supported. Allowed: ${[...BIM_MODEL_ALLOWED_EXTENSIONS].join(', ')}.`,
      );
    }
    const key = this.storage.generateKey(companyId, projectId, 'captures', filename);
    // The 500 MB figure below is still documentation only as far as this
    // presigned PUT's signature goes; see storage.service.ts's
    // getUploadUrl() comment on why _maxSizeBytes isn't wired into the
    // signature itself. Real enforcement now happens in registerModel()
    // below, against the object actually sitting in storage.
    const url = await this.storage.getUploadUrl(key, 'application/octet-stream', BIM_MODEL_MAX_SIZE_BYTES);
    return { ...url, storageKey: key };
  }

  async registerModel(companyId: string, projectId: string, userId: string, dto: { name: string; storageKey: string; format?: string; ifcSchema?: string; originalFilename?: string }) {
    await this.assertProjectBelongsToCompany(companyId, projectId);

    // Real post-upload size enforcement: getModelUploadUrl() never had any
    // client-declared size to check in the first place (unlike captures),
    // so this HEAD-based check against the actual stored object is the only
    // enforcement that exists for IFC uploads. Worth getting right: an
    // oversized IFC file feeds directly into apps/ifc-service's parser, the
    // most resource-hungry consumer of an upload in this codebase.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['captures']);
    const actualSizeBytes = await this.storage.getObjectSize(dto.storageKey);
    if (actualSizeBytes === null) {
      throw new BadRequestException('Uploaded file not found in storage. Complete the upload before registering the model.');
    }
    if (actualSizeBytes > BIM_MODEL_MAX_SIZE_BYTES) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new BadRequestException(
        `Uploaded file (${(actualSizeBytes / 1024 / 1024).toFixed(1)} MB) exceeds the ${BIM_MODEL_MAX_SIZE_BYTES / 1024 / 1024} MB ` +
        'limit for a BIM model. The upload has been rejected and removed.',
      );
    }

    // withTenant required: bim_models carries the tenant_isolation RLS policy.
    const [model] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO bim_models (company_id, project_id, name, format, ifc_schema, storage_key, status, uploaded_by, original_filename)
      VALUES (${companyId}, ${projectId}, ${dto.name}, ${dto.format ?? 'IFC'}, ${dto.ifcSchema ?? null}, ${dto.storageKey}, 'pending', ${userId}, ${dto.originalFilename ?? null})
      RETURNING *
    `);
    await this.enqueueParseJob(companyId, projectId, model.id as string, dto.storageKey);
    return model;
  }

  // bim_elements.model_id -> bim_models(id) ON DELETE CASCADE (migration
  // 001) removes every element extracted from this model; issues.bim_element_id
  // / issues.bim_model_id are both ON DELETE SET NULL, so an issue raised
  // against this model survives, just unlinked. Only the model's own IFC
  // file in storage needs separate cleanup.
  async deleteModel(companyId: string, projectId: string, modelId: string): Promise<void> {
    const result = await this.db.withTenant(companyId, async (sql) => {
      const [model] = await sql<{ storageKey: string | null }[]>`
        SELECT storage_key FROM bim_models WHERE id = ${modelId} AND project_id = ${projectId} AND company_id = ${companyId}
      `;
      const deleteResult = await sql`
        DELETE FROM bim_models WHERE id = ${modelId} AND project_id = ${projectId} AND company_id = ${companyId}
      `;
      return { model, deleteResult };
    });
    if (result.deleteResult.count === 0) throw new NotFoundException('BIM model not found.');

    if (result.model?.storageKey) {
      this.storage.deleteIfExists(result.model.storageKey).catch(err => this.logger.error('Storage cleanup failed', err));
    }
  }

  async bulkDeleteModels(companyId: string, projectId: string, modelIds: string[]): Promise<{ deleted: number; failed: number }> {
    let deleted = 0;
    let failed = 0;
    for (const id of modelIds) {
      try {
        await this.deleteModel(companyId, projectId, id);
        deleted++;
      } catch {
        failed++;
      }
    }
    return { deleted, failed };
  }

  // Same rationale as captures.service.ts's assertProjectBelongsToCompany;
  // this controller has no @RequireProjectPermission gate either, and
  // getModelUploadUrl/registerModel both take a client-supplied projectId.
  private async assertProjectBelongsToCompany(companyId: string, projectId: string): Promise<void> {
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    if (!project) throw new NotFoundException(`Project ${projectId} not found.`);
  }

  // Queues (or re-queues) IFC parsing for a model. Orchestration only;
  // apps/ifc-service owns everything past this point. Each enqueue gets a
  // fresh, unique Bull job id; reusing modelId as the job id was tried
  // first but reverted: Bull treats jobId as a dedup key across a job's
  // entire lifecycle, not just while active, so a second add() with the
  // same id after the first job COMPLETED silently no-ops and returns the
  // stale completed job instead of actually re-running (confirmed via a
  // reprocess resilience test; see MASTER_BACKLOG.md). Idempotency for
  // resume/retry is enforced at the application level instead, via
  // bim_models.stage_completion (see ifc-repository.service.ts).
  private async enqueueParseJob(companyId: string, projectId: string, modelId: string, storageKey: string) {
    const job = await this.ifcQueue.add(
      IFC_PARSE_JOB_NAME,
      { modelId, companyId, projectId, storageKey } satisfies IfcParseJobData,
      { jobId: `${modelId}:${Date.now()}` },
    );
    // withTenant required: bim_models carries the tenant_isolation RLS policy.
    await this.db.withTenant(companyId, sql => sql`
      UPDATE bim_models SET job_id = ${job.id as string}, updated_at = NOW()
      WHERE id = ${modelId} AND company_id = ${companyId}
    `);
    this.logger.log(`BIM model ${modelId} — IFC parsing job ${job.id as string} queued.`);
    return job;
  }

  // H-1 fix (KNOWN_ISSUES_AND_REMEDIATION.md): previously scoped only by
  // company_id; a user authorized for Project A could read/act on
  // Project B's BIM model (including, via getModelViewerData below, a live
  // presigned Fragments file URL) by guessing/enumerating a modelId. This
  // is the shared base every model-scoped method below goes through.
  async getModel(companyId: string, projectId: string, modelId: string) {
    const [model] = await this.db.withTenant(companyId, sql => sql`
      SELECT * FROM bim_models WHERE id = ${modelId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!model) throw new NotFoundException('BIM model not found.');
    return model;
  }

  // Polling-friendly status endpoint for the frontend; deliberately a
  // thin read of bim_models, no cross-service call, so it stays fast and
  // available even if apps/ifc-service is temporarily down.
  async getModelStatus(companyId: string, projectId: string, modelId: string) {
    const model = await this.getModel(companyId, projectId, modelId);
    return {
      id: model.id,
      status: model.status,
      processingStage: model.processingStage,
      processingProgress: model.processingProgress,
      processingError: model.processingError,
      elementCount: model.elementCount,
      parsedAt: model.parsedAt,
    };
  }

  // Re-queues a failed (or stuck) model for reprocessing without
  // re-uploading the file; the storage key doesn't change.
  async reprocessModel(companyId: string, projectId: string, modelId: string) {
    const model = await this.getModel(companyId, projectId, modelId);
    // stage_completion has to be cleared too, not just status; otherwise
    // the resumability logic (built for retrying a crashed job without
    // redoing committed work) sees every stage as already done and skips
    // straight to the end, re-running nothing. A deliberate reprocess
    // should always start over for real.
    // withTenant required; bim_models carries the tenant_isolation RLS policy.
    await this.db.withTenant(companyId, sql => sql`
      UPDATE bim_models
      SET status = 'pending', processing_progress = 0, processing_stage = NULL,
          processing_error = NULL, stage_completion = '{}'::jsonb
      WHERE id = ${modelId} AND company_id = ${companyId}
    `);
    await this.enqueueParseJob(companyId, projectId, modelId, model.storageKey as string);
    return this.getModelStatus(companyId, projectId, modelId);
  }

  // Everything the viewer needs to open a ready model: a presigned URL to
  // the generated Fragments file, plus the current status (so the
  // frontend can show a clear message instead of a broken viewer if the
  // model isn't ready or Fragments generation failed/was skipped).
  async getModelViewerData(companyId: string, projectId: string, modelId: string) {
    const model = await this.getModel(companyId, projectId, modelId);
    if (model.status !== 'ready') {
      return { status: model.status, fragmentsUrl: null, processingError: model.processingError };
    }
    if (!model.fragmentsStorageKey) {
      return { status: 'ready', fragmentsUrl: null, processingError: 'Fragments were not generated for this model — see the import report for warnings.' };
    }
    const fragmentsUrl = await this.storage.getReadUrl(model.fragmentsStorageKey as string, 3600);
    return { status: 'ready', fragmentsUrl, processingError: null };
  }

  // Metadata-only provenance for a model's generated artifacts; what
  // produced this .frag, from which exact IFC, in which environment. Never
  // returns storage credentials, storage URLs, or file bytes; fields are
  // null until the model has been (re)processed by a worker build that
  // records them (see migration 011_bim_model_provenance.sql).
  async getModelProvenance(companyId: string, projectId: string, modelId: string) {
    const model = await this.getModel(companyId, projectId, modelId);
    return {
      modelId: model.id,
      originalFilename: model.originalFilename ?? null,
      storageProvider: 'cloudflare-r2',
      sourceSha256: model.sourceSha256 ?? null,
      sourceSizeBytes: model.sourceSizeBytes ?? null,
      fragmentsSha256: model.fragmentsSha256 ?? null,
      fragmentsSizeBytes: model.fragmentsSizeBytes ?? null,
      generationNodeVersion: model.generationNodeVersion ?? null,
      generationFragmentsVersion: model.generationFragmentsVersion ?? null,
      generationWebIfcVersion: model.generationWebIfcVersion ?? null,
      generationGitCommit: model.generationGitCommit ?? null,
      uploadedAt: model.createdAt,
      generatedAt: model.completedAt ?? null,
    };
  }

  // The IFC-native spatial tree (Site → Building → Storey → Space),
  // returned flat with parent_id so the frontend builds the tree shape;
  // cheaper to transfer and easier to reason about than a nested payload.
  async getHierarchy(companyId: string, projectId: string, modelId: string) {
    await this.getModel(companyId, projectId, modelId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT n.id, n.parent_id, n.ifc_guid, n.ifc_type, n.name, n.elevation,
        COUNT(e.id) AS element_count
      FROM bim_spatial_nodes n
      LEFT JOIN bim_elements e ON e.spatial_node_id = n.id
      WHERE n.model_id = ${modelId} AND n.company_id = ${companyId}
      GROUP BY n.id
      ORDER BY n.elevation NULLS FIRST, n.name
    `);
  }

  // ── BIM Elements ──────────────────────────────────────────────────────────
  async getElements(companyId: string, projectId: string, query: PaginationQuery & {
    modelId?: string; ifcType?: string; levelId?: string; constructionStatus?: string;
  }) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 50, 200);
    const offset  = (page - 1) * perPage;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT e.*,
        COUNT(i.id) FILTER (WHERE i.status NOT IN ('resolved','closed','void')) AS open_issue_count,
        COUNT(cel.id) AS capture_count,
        COUNT(*) OVER() AS full_count
      FROM bim_elements e
      LEFT JOIN issues i ON i.element_id = e.id
      LEFT JOIN capture_element_links cel ON cel.element_id = e.id
      WHERE e.project_id = ${projectId} AND e.company_id = ${companyId}
        AND (${query.modelId ?? null}::uuid IS NULL OR e.model_id = ${query.modelId ?? null}::uuid)
        AND (${query.ifcType ?? null}::text IS NULL OR e.ifc_type = ${query.ifcType ?? null}::text)
        AND (${query.levelId ?? null}::uuid IS NULL OR e.level_id = ${query.levelId ?? null}::uuid)
        AND (${query.constructionStatus ?? null}::text IS NULL OR e.construction_status = ${query.constructionStatus ?? null}::text)
        AND (${query.search ?? null}::text IS NULL OR
          e.ifc_name ILIKE ${'%' + (query.search ?? '') + '%'}
          OR e.ifc_guid ILIKE ${'%' + (query.search ?? '') + '%'})
      GROUP BY e.id
      -- e.id tiebreaker: (ifc_type, ifc_name) is not unique -- many elements
      -- share a type+name (e.g. generic "Beam"/"Fastener" instances) -- so
      -- without a unique final sort key, LIMIT/OFFSET pagination over ties
      -- is unstable and can return the same row on multiple pages while
      -- skipping others entirely. Confirmed by direct reproduction: paging
      -- through this exact endpoint with 200/page returned 2999 rows but
      -- only 2887 distinct ids.
      ORDER BY e.ifc_type, e.ifc_name, e.id
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async getElement(companyId: string, projectId: string, elementId: string) {
    const [el] = await this.db.withTenant(companyId, sql => sql`
      SELECT e.*, m.name AS model_name, l.name AS level_name, sn.name AS spatial_node_name, sn.ifc_type AS spatial_node_type
      FROM bim_elements e
      LEFT JOIN bim_models m ON m.id = e.model_id
      LEFT JOIN levels l ON l.id = e.level_id
      LEFT JOIN bim_spatial_nodes sn ON sn.id = e.spatial_node_id
      WHERE e.id = ${elementId} AND e.project_id = ${projectId} AND e.company_id = ${companyId}
    `);
    if (!el) throw new NotFoundException('BIM element not found.');

    const [quantities, materials, classifications, linkedPins] = await Promise.all([
      this.db.withTenant(companyId, sql => sql`
        SELECT quantity_set, name, quantity_type, value, unit FROM bim_element_quantities
        WHERE element_id = ${elementId} AND company_id = ${companyId} ORDER BY quantity_set, name
      `),
      this.db.withTenant(companyId, sql => sql`
        SELECT mat.name, mat.category FROM bim_element_materials em
        JOIN bim_materials mat ON mat.id = em.material_id
        WHERE em.element_id = ${elementId} AND em.company_id = ${companyId}
      `),
      this.db.withTenant(companyId, sql => sql`
        SELECT system, code, name FROM bim_element_classifications
        WHERE element_id = ${elementId} AND company_id = ${companyId}
      `),
      this.db.withTenant(companyId, sql => sql`
        SELECT loc.id AS location_id, loc.name, loc.drawing_id,
          (SELECT iss.id FROM issues iss WHERE iss.location_id = loc.id ORDER BY iss.created_at ASC LIMIT 1) AS linked_issue_id,
          (SELECT sg.id FROM snag_items sg WHERE sg.location_id = loc.id ORDER BY sg.created_at ASC LIMIT 1) AS linked_snag_id
        FROM locations loc
        WHERE loc.element_id = ${elementId} AND loc.company_id = ${companyId} AND loc.archived_at IS NULL
        ORDER BY loc.created_at DESC LIMIT 1
      `),
    ]);

    return {
      ...el,
      quantities,
      materials,
      classifications,
      linkedPin: linkedPins[0]
        ? {
            ...linkedPins[0],
            linkedRecord: linkedPins[0].linkedIssueId
              ? { type: 'issue', id: linkedPins[0].linkedIssueId }
              : linkedPins[0].linkedSnagId
                ? { type: 'snag', id: linkedPins[0].linkedSnagId }
                : null,
          }
        : null,
    };
  }

  // Flat {ifcGuid, constructionStatus, completionPct} list for every element
  // in a model; deliberately unpaginated and two-three columns wide, for
  // the BIM viewer's colour-coded status overlay (F2), which needs every
  // element's status at once to build its per-status GUID groups, not a
  // page of full element detail. Mirrors getHierarchy()'s "cheap flat read"
  // rationale above.
  async getElementStatusMap(companyId: string, projectId: string, modelId: string) {
    await this.getModel(companyId, projectId, modelId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT ifc_guid, construction_status, completion_pct
      FROM bim_elements WHERE model_id = ${modelId} AND company_id = ${companyId}
    `);
  }

  async getElementByGuid(companyId: string, projectId: string, modelId: string, ifcGuid: string) {
    const [el] = await this.db.withTenant(companyId, sql => sql`
      SELECT id FROM bim_elements WHERE model_id = ${modelId} AND ifc_guid = ${ifcGuid} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!el) throw new NotFoundException(`No element with GUID ${ifcGuid} in this model.`);
    return this.getElement(companyId, projectId, el.id as string);
  }

  // Creates a pin that starts out attached to nothing but this element;
  // no drawing, no position yet. It's a real Location like any other pin,
  // so it shows up normally in the floor-plan pin list and capture picker
  // once someone (from the floor plan side) gives it a position; until
  // then it's still valid, since locations_has_a_place_check now accepts
  // element_id on its own as a place.
  async createPinForElement(companyId: string, projectId: string, elementId: string, userId: string, name: string, assignedTo?: string) {
    // withTenant required: locations carries the tenant_isolation RLS policy.
    const [loc] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO locations (company_id, name, element_id)
      VALUES (${companyId}, ${name}, ${elementId})
      RETURNING id, name, element_id
    `);

    // Every pin automatically gets a matching Issue, linked via
    // issues.location_id (and, for an element-originated pin, issues.element_id
    // too); see the drawings.service.ts createPin() equivalent. assignedTo
    // forwarded the same way, for consistency; not currently sent by
    // PropertyPanel.tsx's "raise issue from element" flow, which has no
    // assignee picker of its own.
    const issue = await this.issues.create(companyId, projectId, userId, {
      issueType: 'general',
      title: name,
      discipline: 'OTHER',
      deadline: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      locationId: loc.id as string,
      elementId,
      assignedTo,
    });

    return { ...loc, issueId: issue.id as string };
  }

  // F2: records completion_pct alongside construction_status, and logs
  // every change to bim_element_status_history with the from/to status and
  // an optional evidence capture_id; same from_value/to_value/capture_id
  // shape as issues.service.ts's addActivity(), so this element's status
  // timeline is auditable the same way an issue's is.
  async updateElementStatus(
    companyId: string, projectId: string, elementId: string, userId: string,
    dto: { status: string; completionPct?: number; captureId?: string },
  ) {
    // H-1 fix: projectId was already a parameter here but was never
    // actually used to scope either query below; a user authorized for
    // Project A could change Project B's element status by supplying
    // Project B's own elementId.
    // withTenant required; bim_elements carries the tenant_isolation RLS policy.
    const [existing] = await this.db.withTenant(companyId, sql => sql`
      SELECT construction_status FROM bim_elements WHERE id = ${elementId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!existing) throw new NotFoundException('BIM element not found.');
    if (dto.captureId) await this.assertCaptureInProject(companyId, projectId, dto.captureId);

    const [el] = await this.db.withTenant(companyId, sql => sql`
      UPDATE bim_elements
      SET construction_status = ${dto.status},
          completion_pct = ${dto.completionPct ?? null},
          installed_at = CASE WHEN ${dto.status} = 'complete' THEN NOW() ELSE installed_at END,
          updated_at = NOW()
      WHERE id = ${elementId} AND project_id = ${projectId} AND company_id = ${companyId}
      RETURNING *
    `);

    // withTenant required: bim_element_status_history carries the tenant_isolation RLS policy.
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO bim_element_status_history (company_id, project_id, element_id, from_status, to_status, completion_pct, capture_id, performed_by)
      VALUES (${companyId}, ${projectId}, ${elementId}, ${existing.constructionStatus as string | null}, ${dto.status}, ${dto.completionPct ?? null}, ${dto.captureId ?? null}, ${userId})
    `);

    return el;
  }

  async getElementStatusHistory(companyId: string, projectId: string, elementId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT h.id, h.from_status, h.to_status, h.completion_pct, h.capture_id, h.created_at,
             u.first_name || ' ' || u.last_name AS performed_by_name,
             c.capture_type, c.title AS capture_title
      FROM bim_element_status_history h
      JOIN users u ON u.id = h.performed_by
      LEFT JOIN captures c ON c.id = h.capture_id
      WHERE h.element_id = ${elementId} AND h.project_id = ${projectId} AND h.company_id = ${companyId}
      ORDER BY h.created_at DESC
    `);
  }

  // H-1 fix: lightweight ownership check for mutation/read routes
  // (linkCaptureToElement/getCapturesForElement) that don't otherwise read
  // the element row; mirrors issues.service.ts's assertIssueInProject.
  private async assertElementInProject(companyId: string, projectId: string, elementId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM bim_elements WHERE id = ${elementId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException('BIM element not found.');
  }

  // H-1 follow-up: linkCaptureToElement()/updateElementStatus()/
  // upsertZoneProgress() all took an optional/required captureId that was
  // never checked; a user authorized for Project A could reference
  // Project B's capture by id. For the two status methods this isn't just
  // a dangling id: getElementStatusHistory()/getZoneProgressHistory() both
  // LEFT JOIN captures and return capture_type/capture_title, so an
  // unchecked cross-project captureId was a real metadata leak into
  // Project A's own history view, not merely an orphaned reference.
  private async assertCaptureInProject(companyId: string, projectId: string, captureId: string): Promise<void> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException('Capture not found.');
  }

  // ── Capture ↔ Element linking ─────────────────────────────────────────────
  async linkCaptureToElement(companyId: string, projectId: string, captureId: string, elementId: string, userId: string, linkType = 'documents') {
    await this.assertElementInProject(companyId, projectId, elementId);
    await this.assertCaptureInProject(companyId, projectId, captureId);
    // withTenant required: capture_element_links carries the tenant_isolation RLS policy.
    const [link] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO capture_element_links (capture_id, element_id, company_id, link_type, linked_by)
      VALUES (${captureId}, ${elementId}, ${companyId}, ${linkType}, ${userId})
      ON CONFLICT (capture_id, element_id) DO UPDATE SET link_type = ${linkType}
      RETURNING *
    `);
    return link;
  }

  // Routed through whichever Location (pin) carries this element's
  // element_id, not through capture_element_links; a photo attaches to a
  // Place, and a Place can now be a BIM element, the same as it can be a
  // floor-plan position. capture_element_links stays in the schema, unused,
  // same as capture_drawing_links was before the pins work replaced it.
  async getCapturesForElement(companyId: string, projectId: string, elementId: string) {
    await this.assertElementInProject(companyId, projectId, elementId);
    return this.db.withTenant(companyId, sql => sql`
      SELECT c.id, c.capture_type, c.captured_at, c.phase, c.title, c.status,
             NULL::varchar AS link_type,
             u.first_name || ' ' || u.last_name AS captured_by_name
      FROM locations loc
      JOIN captures c ON c.location_id = loc.id AND c.status = 'ready'
      JOIN users u ON u.id = c.captured_by
      WHERE loc.element_id = ${elementId} AND loc.company_id = ${companyId}
        AND loc.archived_at IS NULL
      ORDER BY c.captured_at DESC
    `);
  }

  // ── Progress summary by element type ─────────────────────────────────────
  async getProgressSummary(companyId: string, projectId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT
        e.ifc_type,
        COUNT(*)                                                      AS total,
        COUNT(*) FILTER (WHERE e.construction_status = 'complete')   AS complete,
        COUNT(*) FILTER (WHERE e.construction_status = 'in_progress') AS in_progress,
        COUNT(*) FILTER (WHERE e.construction_status = 'defective')  AS defective,
        COUNT(*) FILTER (WHERE e.construction_status IS NULL OR e.construction_status = 'not_started') AS not_started,
        ROUND(100.0 * COUNT(*) FILTER (WHERE e.construction_status = 'complete') / NULLIF(COUNT(*), 0), 1) AS completion_pct
      FROM bim_elements e
      WHERE e.project_id = ${projectId} AND e.company_id = ${companyId}
      GROUP BY e.ifc_type
      ORDER BY total DESC
    `);
  }

  // F2: element-completion rollup per level (building is a live rollup of
  // its levels, computed on the frontend from this same row set; no
  // separate building-level query needed). zone_progress is LEFT JOINed in
  // so a level with no elements yet (or an explicitly-set zone status with
  // no elements at all) still shows up.
  async getLevelProgressSummary(companyId: string, projectId: string, filters?: { buildingId?: string; levelId?: string }) {
    return this.db.withTenant(companyId, sql => {
      const buildingFilter = filters?.buildingId ? sql`AND b.id = ${filters.buildingId}` : sql``;
      const levelFilter = filters?.levelId ? sql`AND lvl.id = ${filters.levelId}` : sql``;
      return sql`
        SELECT
          lvl.id AS level_id, lvl.name AS level_name, lvl.level_order,
          b.id AS building_id, b.name AS building_name,
          COUNT(e.id)                                                     AS element_total,
          COUNT(e.id) FILTER (WHERE e.construction_status = 'complete')   AS element_complete,
          COUNT(e.id) FILTER (WHERE e.construction_status = 'in_progress') AS element_in_progress,
          COUNT(e.id) FILTER (WHERE e.construction_status = 'defective')  AS element_defective,
          COUNT(e.id) FILTER (WHERE e.construction_status IS NULL OR e.construction_status = 'not_started') AS element_not_started,
          ROUND(100.0 * COUNT(e.id) FILTER (WHERE e.construction_status = 'complete') / NULLIF(COUNT(e.id), 0), 1) AS element_completion_pct,
          zp.status AS zone_status, zp.completion_pct AS zone_completion_pct, zp.updated_at AS zone_updated_at
        FROM levels lvl
        JOIN buildings b ON b.id = lvl.building_id
        LEFT JOIN bim_elements e ON e.level_id = lvl.id AND e.project_id = ${projectId} AND e.company_id = ${companyId}
        LEFT JOIN zone_progress zp ON zp.level_id = lvl.id AND zp.company_id = ${companyId}
        WHERE b.project_id = ${projectId} AND b.company_id = ${companyId} ${buildingFilter} ${levelFilter}
        GROUP BY lvl.id, lvl.name, lvl.level_order, b.id, b.name, zp.status, zp.completion_pct, zp.updated_at
        ORDER BY b.name, lvl.level_order
      `;
    });
  }

  // ── Zone (level) progress ─────────────────────────────────────────────────
  // "Zone" maps onto the existing levels table; see migration 055's header
  // comment. One current-status row per level (upserted here), with every
  // change logged to zone_progress_history, mirroring bim_element_status_history.
  async upsertZoneProgress(
    companyId: string, projectId: string, levelId: string, userId: string,
    dto: { status: string; completionPct?: number; captureId?: string },
  ) {
    const [level] = await this.db.withTenant(companyId, sql => sql`
      SELECT lvl.id FROM levels lvl JOIN buildings b ON b.id = lvl.building_id
      WHERE lvl.id = ${levelId} AND b.project_id = ${projectId} AND b.company_id = ${companyId}
    `);
    if (!level) throw new NotFoundException('Level not found in this project.');
    if (dto.captureId) await this.assertCaptureInProject(companyId, projectId, dto.captureId);

    const [existing] = await this.db.withTenant(companyId, sql => sql`
      SELECT status FROM zone_progress WHERE level_id = ${levelId} AND company_id = ${companyId}
    `);

    // withTenant required: zone_progress carries the tenant_isolation RLS policy.
    const [zone] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO zone_progress (company_id, project_id, level_id, status, completion_pct, capture_id, updated_by)
      VALUES (${companyId}, ${projectId}, ${levelId}, ${dto.status}, ${dto.completionPct ?? null}, ${dto.captureId ?? null}, ${userId})
      ON CONFLICT (level_id) DO UPDATE SET
        status = ${dto.status}, completion_pct = ${dto.completionPct ?? null},
        capture_id = ${dto.captureId ?? null}, updated_by = ${userId}, updated_at = NOW()
      RETURNING *
    `);

    // withTenant required: zone_progress_history carries the tenant_isolation RLS policy.
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO zone_progress_history (company_id, project_id, level_id, from_status, to_status, completion_pct, capture_id, performed_by)
      VALUES (${companyId}, ${projectId}, ${levelId}, ${existing?.status as string | undefined ?? null}, ${dto.status}, ${dto.completionPct ?? null}, ${dto.captureId ?? null}, ${userId})
    `);

    return zone;
  }

  async getZoneProgressHistory(companyId: string, projectId: string, levelId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT h.id, h.from_status, h.to_status, h.completion_pct, h.capture_id, h.created_at,
             u.first_name || ' ' || u.last_name AS performed_by_name,
             c.capture_type, c.title AS capture_title
      FROM zone_progress_history h
      JOIN users u ON u.id = h.performed_by
      LEFT JOIN captures c ON c.id = h.capture_id
      WHERE h.level_id = ${levelId} AND h.project_id = ${projectId} AND h.company_id = ${companyId}
      ORDER BY h.created_at DESC
    `);
  }
}