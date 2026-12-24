import { createHash, randomUUID } from 'crypto';
import type { CompanyRole } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { claimDrawingNumber, DRAWING_NUMBER_WS_PATTERN, rethrowAsDuplicateDrawingNumber, type DocumentIdentityScope } from './drawing-number';
import { resolveIncomingRevision, type ResolutionResult } from './drawing-identity';
import { buildSupersededViewingCopy } from './drawing-watermark';
import { buildStampedDownloadCopy } from './drawing-stamp';
import { buildMergedPackagePdf, type MergedPackagePart } from './packages/package-merged-pdf';
import { resolveDocumentScope, type DocumentScope } from './document-scope';
import JSZip from 'jszip';
import { filterLogicalDrawings, groupLogicalDrawings, loadRegisterMembers, resolveLogicalGroup } from './logical-register';
import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, Optional } from '@nestjs/common';
import { deleteInBackground } from '../../common/storage/delete-in-background';
import type {
  SiteDrawing, SiteDrawingRevision, SiteDrawingWithCurrentRevision, SiteDrawingWorkflowStatus,
  SiteDrawingOfflinePackage, SiteDrawingOfflinePackageStatus, SiteDrawingSourceHealth, ExtractedDrawingFields,
  SiteDrawingOrgMapping, SiteDrawingOrgMappingRole, SiteDrawingResolution,
} from '@engineeringos/types';
import { siteDrawingOverlay, supersededWatermarkLine, parseDisciplineFromDrawingNumber, naturalSorted, downloadsApprovedOnlyByRole, drawingDownloadBlockReason } from '@engineeringos/types';
import { documentDownloadBlockReason, edarStamp, edarViewNeedsPendingCopy, isEdarGoverned, isEdarReleased, isM4ReleaseStatus, type EdarRegisterFilter, type M4ReleaseStatus, EDAR_REGISTER_FILTERS } from '@engineeringos/types';
import { buildEdarStampedCopy } from './edar/edar-stamp';
import { loadActiveRelease, loadRowSummaries, revisionIdsForFilter } from './edar/edar-queries';
import { stampDateLabel } from './drawing-stamp';
import {
  DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DOCUMENT_UPLOAD_CONTENT_TYPES, allowedUploadExtensions, fileExtensionOf, canDownloadDrawingPdfByRole, DISCIPLINE_TABS, DISCIPLINE_TAB_LABELS, siteDrawingPartyOf, disciplineTabFor, isDocumentCategory,
  type DocumentCategory, type DisciplineTab, type ContractorPartyType, type DocumentHubCounts,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import { NotificationsService, type NotificationPriority } from '../notifications/notifications.service';
import { DrawingEventDispatchTrigger } from './notifications/drawing-event-dispatch-trigger.service';
import { SIGNED_URL_TTL_SECONDS } from '../storage/signed-url-ttl';
import { recordDrawingChange, snapshotDrawing } from './drawing-change-events';
import { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import { isConfirmedCurrent } from './site-drawing-workflow';
import { buildSiteDrawingRegisterWorkbookBuffer, type SiteDrawingRegisterRow } from './site-drawing-register-xls';
import { extractDrawingFields, extractDrawingFieldsFromUrl } from './extraction/extract-drawing-fields';
import type { RegisterSiteDrawingDto } from './dto/register-drawing.dto';
import type { RegisterSiteDrawingRevisionDto } from './dto/register-revision.dto';
import type { CompleteOfflinePackageDto } from './dto/offline-package.dto';
import type { UpdateSiteDrawingDto } from './dto/update-site-drawing.dto';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { errorMessage } from '../../common/exceptions/error-message';

// A linked source (e.g. SharePoint) that stalls must not hold the request open
// indefinitely; the caller's catch turns the abort into a 503.
const SOURCE_FETCH_TIMEOUT_MS = 60_000;

const DRAWING_MAX_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB: larger than the floor-plan drawings cap; real IFC/architectural PDF sets run bigger

export interface SiteDrawingFilters {
  search?: string;
  discipline?: string;
  buildingOrZone?: string;
  floorOrLevel?: string;
  responsibleSubcontractor?: string;
  workflowStatus?: SiteDrawingWorkflowStatus;
  // Projects Documents Hub (migration 131). Omitted = SITE_DRAWING, so every existing caller sees what it saw.
  documentCategory?: DocumentCategory;
  disciplineTab?: DisciplineTab;
  contractorId?: string;
  // Site Drawings only: Main Contractor (includes drawings with no party stored) or Subcontractor.
  party?: ContractorPartyType;
  // Site Drawings only (EDAR): pending / rectification / verification / on_hold / released / overdue.
  edar?: EdarRegisterFilter;
  page?: number;
  perPage?: number;
}


export interface BulkFailure { id: string; reason: string }

@Injectable()
export class SiteDrawingsService {
  private readonly logger = new Logger(SiteDrawingsService.name);
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly adapters: SiteDrawingAdapterRegistry,
    private readonly notifications: NotificationsService,
    private readonly aiClient: AiClientService,
    // Optional so hand-built specs keep working; always provided by SiteDrawingsModule.
    @Optional() private readonly eventTrigger?: DrawingEventDispatchTrigger,
  ) {}

  // After a drawing operation COMMITS: ask the worker to deliver the change events that operation wrote to the
  // outbox in its own transaction. The events are already durable; if the queue is unreachable the per-minute
  // sweeper delivers them. There is no direct-notification path: the outbox is the only one.
  async afterDrawingChanges(companyId: string, batchId?: string | null): Promise<void> {
    await this.eventTrigger?.afterCommit(companyId, batchId ?? null);
  }

  // ── Upload / registration (Local/internal source; brief section 6's
  // "first source for which valid API access and administrator
  // authorization are available": our own platform needs neither, unlike
  // SharePoint/Aconex/Procore, which all require admin-provisioned
  // credentials this environment does not have) ──────────────────────────

  async getUploadUrl(companyId: string, projectId: string, filename: string, documentCategory?: string) {
    await assertProjectInCompany(this.db, companyId, projectId);
    const category = this.categoryFilter(documentCategory);
    const ext = fileExtensionOf(filename);
    this.assertExtensionAllowed(category, ext);
    const key = this.storage.generateKey(companyId, projectId, 'documents', filename);
    const url = await this.storage.getUploadUrl(key, DOCUMENT_UPLOAD_CONTENT_TYPES[ext], DRAWING_MAX_SIZE_BYTES);
    return { ...url, storageKey: key };
  }

  // The one place the per-category file-type rule is enforced on the server (types: DOCUMENT_UPLOAD_EXTENSIONS).
  private assertExtensionAllowed(category: DocumentCategory, ext: string): void {
    const allowed = allowedUploadExtensions(category);
    if (!allowed.includes(ext)) {
      const names = allowed.map((e) => e.toUpperCase()).join(', ');
      throw new BadRequestException(`File type ".${ext}" is not supported here. Allowed: ${names}.`);
    }
  }

  private async assertUploadedSizeWithinLimit(companyId: string, projectId: string, storageKey: string): Promise<number> {
    // Ownership first (403, no storage access); see storage-ownership.ts.
    assertStorageKeyOwnedBy(storageKey, companyId, projectId, ['documents']);
    const actualSizeBytes = await verifyUploadedSize(this.storage, storageKey, DRAWING_MAX_SIZE_BYTES, { noun: 'file', before: 'registering the drawing' });
    return actualSizeBytes;
  }

  // Lets "Register a drawing" (a single manual upload) auto-fill from the
  // same embedded-text/OCR pipeline the bulk import path already uses,
  // instead of asking the uploader to type everything from a blank form.
  // Read-only: never writes a drawing/revision row itself -- the caller
  // still submits the (possibly corrected) fields through registerDrawing()
  // afterward, same "never invent, always let a human confirm" rule the
  // import pipeline already follows. Returns null (not a thrown error) when
  // nothing could be confidently read; the form just stays blank for manual
  // entry, exactly like today.
  async extractFields(companyId: string, projectId: string, storageKey: string): Promise<ExtractedDrawingFields | null> {
    await assertProjectInCompany(this.db, companyId, projectId);
    // Only a PDF has a title block to read; a Word, Excel or PowerPoint file is filled in by hand.
    if (fileExtensionOf(storageKey) !== 'pdf') return null;
    await this.assertUploadedSizeWithinLimit(companyId, projectId, storageKey);
    const buffer = await this.storage.download(storageKey);
    const { fields } = await extractDrawingFields(this.storage, this.aiClient, companyId, projectId, storageKey, buffer, storageKey);
    return fields;
  }

  // Re-runs extraction against a drawing's CURRENT revision file in place
  // -- no re-upload needed. For when extraction was run against an older,
  // buggier version of the engine (a drawing registered before an
  // accuracy fix shipped, still sitting on the resulting fallback-to-
  // filename drawingNumber/drawingTitle and 'UNVERIFIED' revisionNumber --
  // see SiteDrawingImportProcessor's own fallback, UNVERIFIED_REVISION_
  // NUMBER's comment). Read-only, same contract as extractFields(): never
  // writes anything itself. A caller applies the (possibly corrected)
  // result through updateDrawing(), same as a fresh extraction's result
  // is only ever applied through registerDrawing() -- a human always
  // confirms before this overwrites anything.
  //
  // Works for a revision with no local storageKey too (synced from an
  // external source, e.g. BIM360/SharePoint/Aconex): resolves a read URL
  // through that source's own adapter instead, the same path
  // getAuthorizedDownloadUrl() already uses for viewing such a revision.
  async reExtractFields(companyId: string, projectId: string, drawingId: string): Promise<ExtractedDrawingFields | null> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [drawing] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`
      SELECT * FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}
    `);
    if (!drawing) throw new NotFoundException(`Drawing ${drawingId} not found.`);
    if (!drawing.currentRevisionId) throw new BadRequestException('This drawing has no current revision to re-extract from.');

    const [revision] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRevisionRow[]>`
      SELECT * FROM site_drawing_revisions WHERE id = ${drawing.currentRevisionId}
    `);
    if (!revision) throw new NotFoundException(`Revision ${drawing.currentRevisionId} not found.`);
    if (revision.storageKey && fileExtensionOf(revision.storageKey) !== 'pdf') return null; // nothing to read in a Word/Excel/PowerPoint file

    const readUrl = revision.storageKey
      ? await this.storage.getReadUrl(revision.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingAiExtraction)
      : (await this.getAuthorizedFileFromSource(companyId, projectId, revision)).url;

    const { fields } = await extractDrawingFieldsFromUrl(this.aiClient, companyId, projectId, readUrl, drawingId);
    return fields;
  }

  // Registers a file against the drawing identified by project + normalised
  // Drawing Number. A number that is new creates the drawing; a number that
  // already exists is NOT an error and never a second record: the file is
  // resolved against the existing drawing by the central resolver
  // (drawing-identity.ts): new revision, no-op, history, or review conflict.
  async registerDrawing(companyId: string, projectId: string, userId: string, dto: RegisterSiteDrawingDto): Promise<SiteDrawingWithCurrentRevision> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const scope = await this.resolveDocumentScope(companyId, projectId, dto);
    this.assertExtensionAllowed(scope.documentCategory as DocumentCategory, fileExtensionOf(dto.storageKey));
    const fileSizeBytes = await this.assertUploadedSizeWithinLimit(companyId, projectId, dto.storageKey);
    const contentHash = await this.hashStoredFile(dto.storageKey);
    const result = await this.resolveManual(companyId, projectId, userId, dto.drawingNumber, {
      drawingTitle: dto.drawingTitle, discipline: scope.discipline ?? dto.discipline, buildingOrZone: dto.buildingOrZone, floorOrLevel: dto.floorOrLevel,
      originator: dto.originator, responsibleSubcontractor: dto.responsibleSubcontractor,
      documentCategory: scope.documentCategory, contractorId: scope.contractorId, submissionType: scope.submissionType,
    }, dto, fileSizeBytes, contentHash);
    await this.afterManualResolution(companyId, dto.storageKey, result);
    return result;
  }

  // Explicit "Add Revision" on a drawing the user is looking at. Goes through
  // the same resolver as every other path, so it gets the same protections
  // (same revision = no-op, same label with different content = conflict,
  // older revision never downgrades the current one).
  async addRevision(companyId: string, projectId: string, drawingId: string, userId: string, dto: RegisterSiteDrawingRevisionDto): Promise<SiteDrawingWithCurrentRevision> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const fileSizeBytes = await this.assertUploadedSizeWithinLimit(companyId, projectId, dto.storageKey);
    const contentHash = await this.hashStoredFile(dto.storageKey);
    const [existing] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}`);
    if (!existing) throw new NotFoundException(`Drawing ${drawingId} not found.`);
    this.assertExtensionAllowed(existing.documentCategory ?? 'SITE_DRAWING', fileExtensionOf(dto.storageKey));
    // The revision belongs to THIS document: its category and contractor are its identity (migration 131).
    const result = await this.resolveManual(companyId, projectId, userId, existing.drawingNumber, {
      drawingTitle: existing.drawingTitle,
      documentCategory: existing.documentCategory ?? 'SITE_DRAWING', contractorId: existing.contractorId ?? null, submissionType: existing.submissionType ?? null,
    }, {
      revisionNumber: dto.revisionNumber, workflowStatus: dto.workflowStatus, issueDate: dto.issueDate, storageKey: dto.storageKey,
    }, fileSizeBytes, contentHash, dto.offlineEligibility);
    await this.afterManualResolution(companyId, dto.storageKey, result);
    return result;
  }

  private async resolveManual(
    companyId: string, projectId: string, userId: string, drawingNumber: string,
    meta: {
      drawingTitle: string; discipline?: string; buildingOrZone?: string; floorOrLevel?: string; originator?: string; responsibleSubcontractor?: string;
      documentCategory?: DocumentCategory; contractorId?: string | null; submissionType?: ContractorPartyType | null;
    },
    file: { revisionNumber: string; workflowStatus: SiteDrawingWorkflowStatus; issueDate?: string; storageKey: string },
    fileSizeBytes: number, contentHash: string | null, offlineEligibility?: boolean,
  ): Promise<SiteDrawingWithCurrentRevision & { resolution: SiteDrawingResolution; uploadedFileUnused: boolean }> {
    return this.db.withTenant(companyId, async (sql) => {
      const res = await resolveIncomingRevision(sql, {
        companyId, projectId, origin: 'manual', drawingNumber, ...meta,
        revisionNumber: file.revisionNumber, workflowStatus: file.workflowStatus, issueDate: file.issueDate ?? null,
        fileSizeBytes, contentHash, storageKey: file.storageKey, sourceProvider: 'internal', uploadedBy: userId, extractionStatus: 'MANUAL',
      });
      if (offlineEligibility === false && res.revisionId && res.outcome !== 'unchanged') {
        await sql`UPDATE site_drawing_revisions SET offline_eligibility = false WHERE id = ${res.revisionId}`;
      }
      const [drawing] = await sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${res.drawingId}`;
      const [current] = drawing.currentRevisionId ? await sql<SiteDrawingRevisionRow[]>`SELECT * FROM site_drawing_revisions WHERE id = ${drawing.currentRevisionId}` : [];
      return {
        ...toSiteDrawing(drawing), currentRevision: current ? toSiteDrawingRevision(current) : null,
        resolution: toResolution(res), uploadedFileUnused: res.uploadedFileUnused,
      };
    }).catch((err) => rethrowAsDuplicateDrawingNumber(err, drawingNumber));
  }

  // After the transaction: remove an uploaded object no revision kept (an
  // identical re-upload), and hand the change events to the worker.
  private async afterManualResolution(
    companyId: string, storageKey: string,
    result: { uploadedFileUnused: boolean },
  ): Promise<void> {
    if (result.uploadedFileUnused) await this.storage.deleteIfExists(storageKey).catch(() => undefined);
    // The change events were written to the outbox in the resolver's transaction; the worker notifies the
    // project members (in-app + consented WhatsApp).
    await this.afterDrawingChanges(companyId);
  }

  // Best-effort SHA-256 of an uploaded object, so a repeat upload of the very
  // same file is recognised and a same-revision-different-file is flagged.
  // Unavailable storage degrades to "no hash" (size comparison still applies).
  private async hashStoredFile(storageKey: string): Promise<string | null> {
    try {
      return createHash('sha256').update(await this.storage.download(storageKey)).digest('hex');
    } catch {
      return null;
    }
  }

  // ── Projects Documents Hub: category, contractor and discipline of a new document ──
  // Validates what the database also enforces (migration 131), so the user gets a clear message instead of a
  // constraint error: the contractor must exist in THIS project's registry, be active and have the party type the
  // category requires; the discipline must be one of the category's tabs. Site Drawings are unchanged and make no
  // extra query.
  // Validates a document's category, contractor, submission type and discipline (Phase 1 safeguard 1, at the
  // application edge; the database checks it again). Shared with the ZIP import and the contractor move.
  private resolveDocumentScope(
    companyId: string, projectId: string,
    dto: { documentCategory?: string; contractorId?: string; submissionType?: string; discipline?: string },
  ): Promise<DocumentScope> {
    return resolveDocumentScope(this.db, companyId, projectId, dto);
  }

  // ── Register: search, filter, list ──────────────────────────────────────

  // The Hub's filter bar (SiteDrawingHubPage.tsx) keeps every unset filter
  // as '' rather than undefined (a controlled-input/Listbox convention --
  // "All disciplines" etc. is represented as the empty string), and sends
  // it straight through as a query param. Each filter clause below only
  // skips itself on NULL (`${x ?? null}::text IS NULL`), so an empty
  // string was falling through to an actual equality/tsquery check against
  // '' -- which matches nothing -- silently filtering out every drawing on
  // first load. Normalizing '' (and whitespace-only) to undefined here,
  // once, is the fix: it matches exportSiteDrawingRegister()'s own
  // existing (client-side only) empty-string stripping, but makes it a
  // real contract of this method instead of something only one caller
  // happened to do correctly.
  private normalizeFilters<T extends SiteDrawingFilters>(filters: T): T {
    const clean = (v: string | undefined) => (v && v.trim() !== '' ? v : undefined);
    return {
      ...filters,
      search: clean(filters.search),
      discipline: clean(filters.discipline),
      buildingOrZone: clean(filters.buildingOrZone),
      floorOrLevel: clean(filters.floorOrLevel),
      responsibleSubcontractor: clean(filters.responsibleSubcontractor),
      workflowStatus: filters.workflowStatus ? filters.workflowStatus : undefined,
      documentCategory: this.categoryFilter(filters.documentCategory),
      disciplineTab: this.tabFilter(filters.disciplineTab),
      contractorId: clean(filters.contractorId),
      party: filters.party === 'main_contractor' || filters.party === 'subcontractor' ? filters.party : undefined,
      edar: this.edarFilter(filters.edar),
    };
  }

  // Site Drawings: keep only the drawings of one party. The party is not part of the logical register's own
  // grouping (that file is not touched); it is read here from the representative drawing's own row.
  private async filterByParty<G extends { representative: { id: string } }>(
    sql: Parameters<Parameters<DatabaseService['withTenant']>[1]>[0], projectId: string, filters: SiteDrawingFilters, groups: G[],
  ): Promise<G[]> {
    if (!filters.party || (filters.documentCategory ?? 'SITE_DRAWING') !== 'SITE_DRAWING') return groups;
    const parties = await this.siteDrawingParties(sql, projectId);
    return groups.filter((g) => siteDrawingPartyOf(parties.get(g.representative.id)) === filters.party);
  }

  private async siteDrawingParties(sql: Parameters<Parameters<DatabaseService['withTenant']>[1]>[0], projectId: string): Promise<Map<string, string | null>> {
    const rows = await sql<{ id: string; submissionType: string | null }[]>`
      SELECT id, submission_type FROM site_drawings WHERE project_id = ${projectId} AND document_category = 'SITE_DRAWING'`;
    return new Map(rows.map((r) => [r.id, r.submissionType]));
  }

  private edarFilter(v: string | undefined): EdarRegisterFilter | undefined {
    if (!v || v.trim() === '') return undefined;
    if (!(EDAR_REGISTER_FILTERS as readonly string[]).includes(v)) throw new BadRequestException(`Unknown engineering review filter "${v}". Use one of: ${EDAR_REGISTER_FILTERS.join(', ')}.`);
    return v as EdarRegisterFilter;
  }

  // EDAR register filter: keep only the logical drawings whose current revision matches (Site Drawings only).
  private async filterByEdar<G extends { representative: { currentRevisionId: string | null } }>(sql: TransactionSql, projectId: string, filters: SiteDrawingFilters, groups: G[]): Promise<G[]> {
    if (!filters.edar || (filters.documentCategory ?? 'SITE_DRAWING') !== 'SITE_DRAWING') return groups;
    const ids = await revisionIdsForFilter(sql, projectId, filters.edar);
    return groups.filter((g) => g.representative.currentRevisionId && ids.has(g.representative.currentRevisionId));
  }

  // Attach each Site Drawing's EDAR register summary (release status, pending comments, reviewer, SLA).
  private async withEdarSummaries(sql: TransactionSql, projectId: string, data: SiteDrawingWithCurrentRevision[]): Promise<SiteDrawingWithCurrentRevision[]> {
    const ids = data.filter((d) => isEdarGoverned(d.documentCategory) && d.currentRevision).map((d) => d.currentRevision!.id);
    if (ids.length === 0) return data;
    const summaries = await loadRowSummaries(sql, projectId, ids);
    return data.map((d) => (d.currentRevision && summaries.has(d.currentRevision.id) ? { ...d, edar: summaries.get(d.currentRevision.id)! } : d));
  }

  private categoryFilter(v: string | undefined): DocumentCategory {
    if (!v || v.trim() === '') return 'SITE_DRAWING';
    if (!isDocumentCategory(v)) throw new BadRequestException(`Unknown document category "${v}". Use one of: ${DOCUMENT_CATEGORIES.join(', ')}.`);
    return v;
  }

  private tabFilter(v: string | undefined): DisciplineTab | undefined {
    if (!v || v.trim() === '') return undefined;
    const t = v.toUpperCase() as DisciplineTab;
    if (!(DISCIPLINE_TABS as readonly string[]).includes(t)) throw new BadRequestException(`Unknown discipline tab "${v}". Use one of: ${DISCIPLINE_TABS.join(', ')}.`);
    return t;
  }

  async listDrawings(companyId: string, projectId: string, rawFilters: SiteDrawingFilters): Promise<{ data: SiteDrawingWithCurrentRevision[]; total: number }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const filters = this.normalizeFilters(rawFilters);
    const page = Math.max(1, filters.page ?? 1);
    const perPage = Math.min(200, Math.max(1, filters.perPage ?? 50));
    const offset = (page - 1) * perPage;

    return this.db.withTenant(companyId, async (sql) => {
      // One row per LOGICAL drawing (project + normalised number): legacy registers can still hold several
      // site_drawings rows for one number; they are grouped here (see logical-register.ts), never merged.
      const groups = await this.filterByEdar(sql, projectId, filters, await this.filterByParty(sql, projectId, filters, filterLogicalDrawings(
        groupLogicalDrawings(await loadRegisterMembers(sql, projectId, filters.search ?? null, filters.documentCategory)), filters)));
      const total = groups.length;
      const pageGroups = groups.slice(offset, offset + perPage);
      if (pageGroups.length === 0) return { data: [], total };
      const rows = await this.loadDrawingRows(sql, projectId, pageGroups.map((g) => g.representative.id));
      const byId = new Map(rows.map((r) => [r.id, r]));
      const data = pageGroups.map((g) => {
        const row = byId.get(g.representative.id)!;
        return {
          ...toSiteDrawing(row),
          currentRevision: row.revisionId ? toSiteDrawingRevisionFromJoin(row) : null,
          ...(g.members.length > 1 ? { consolidatedRecordCount: g.members.length } : {}),
        };
      });
      return { data: await this.withEdarSummaries(sql, projectId, data), total };
    });
  }

  // The package view shows the SAME rows the flat register shows, so it loads them through the same query and
  // mapping. Read-only; returns the drawings in the order of `ids` (ids not in this project are dropped).
  async getDrawingsWithCurrentRevision(companyId: string, projectId: string, ids: string[]): Promise<SiteDrawingWithCurrentRevision[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    if (ids.length === 0) return [];
    return this.db.withTenant(companyId, async (sql) => {
      const rows = await this.loadDrawingRows(sql, projectId, ids);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const data = ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [{ ...toSiteDrawing(row), currentRevision: row.revisionId ? toSiteDrawingRevisionFromJoin(row) : null }] : [];
      });
      return this.withEdarSummaries(sql, projectId, data);
    });
  }

  private loadDrawingRows(sql: TransactionSql, projectId: string, ids: string[]) {
    return sql<(SiteDrawingRow & SiteDrawingRevisionJoinRow)[]>`
      SELECT d.*, (SELECT NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '') FROM users u WHERE u.id = d.created_by) AS created_by_name,
             (SELECT pc.name FROM project_contractors pc WHERE pc.id = d.contractor_id) AS contractor_name,
             r.id AS revision_id, r.revision_number, r.workflow_status AS revision_workflow_status,
             r.source_status_raw, r.issue_date, r.source_modified_at, r.last_verified_at, r.content_hash,
             r.storage_key, r.source_revision_id, r.source_web_url AS revision_source_web_url, r.file_size_bytes,
             r.supersedes_revision_id, r.is_superseded, r.offline_eligibility, r.synchronization_status,
             r.uploaded_by, r.document_classification, r.suitability_code, r.extraction_status,
             r.extracted_fields_raw, r.import_batch_id, r.review_notes, r.m4_release_status,
             r.created_at AS revision_created_at, r.updated_at AS revision_updated_at, r.source_provider AS revision_source_provider
      FROM site_drawings d
      LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
      WHERE d.project_id = ${projectId} AND d.id = ANY(${ids}::uuid[])
    `;
  }

  // Distinct discipline/building/floor values actually present, for filter
  // dropdowns; never a hardcoded list, since every project's own taxonomy
  // differs.
  // Scoped to one document category (default Site Drawings, exactly the values shown before migration 131).
  async getFilterOptions(companyId: string, projectId: string, documentCategory?: string) {
    const category = this.categoryFilter(documentCategory);
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, sql => sql<{ discipline: string | null; buildingOrZone: string | null; floorOrLevel: string | null; responsibleSubcontractor: string | null }[]>`
      SELECT DISTINCT COALESCE(discipline, upper(substring(drawing_number from '(?i)(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)'))) AS discipline, building_or_zone, floor_or_level, responsible_subcontractor FROM site_drawings WHERE project_id = ${projectId} AND document_category = ${category}
    `).then((rows) => ({
      disciplines: naturalSorted(new Set(rows.map(r => r.discipline).filter((v): v is string => Boolean(v)))),
      buildingsOrZones: naturalSorted(new Set(rows.map(r => r.buildingOrZone).filter((v): v is string => Boolean(v)))),
      floorsOrLevels: naturalSorted(new Set(rows.map(r => r.floorOrLevel).filter((v): v is string => Boolean(v)))),
      subcontractors: naturalSorted(new Set(rows.map(r => r.responsibleSubcontractor).filter((v): v is string => Boolean(v)))),
    }));
  }

  // Tab badges for the Projects Documents Hub: logical documents per category and discipline tab. Same grouping
  // as the register (legacy duplicate drawing rows count once). A Site Drawing whose code is not recognised counts
  // under OTHER, so the per-tab counts always add up to the category total.
  async getHubCounts(companyId: string, projectId: string): Promise<DocumentHubCounts> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [members, parties] = await this.db.withTenant(companyId, async (sql) => [await loadRegisterMembers(sql, projectId, null, 'ALL'), await this.siteDrawingParties(sql, projectId)] as const);
    const siteDrawingParties: NonNullable<DocumentHubCounts['siteDrawingParties']> = {
      main_contractor: { total: 0, disciplines: {} }, subcontractor: { total: 0, disciplines: {} },
    };
    const categories = Object.fromEntries(DOCUMENT_CATEGORIES.map((c) => [c, { total: 0, disciplines: {} }])) as DocumentHubCounts['categories'];
    for (const g of groupLogicalDrawings(members)) {
      const rep = g.representative;
      const c = categories[rep.documentCategory ?? 'SITE_DRAWING'];
      const tab = rep.disciplineTab ?? 'OTHER';
      c.total += 1;
      c.disciplines[tab] = (c.disciplines[tab] ?? 0) + 1;
      if ((rep.documentCategory ?? 'SITE_DRAWING') === 'SITE_DRAWING') {
        const pc = siteDrawingParties[siteDrawingPartyOf(parties.get(rep.id))];
        pc.total += 1;
        pc.disciplines[tab] = (pc.disciplines[tab] ?? 0) + 1;
      }
    }
    return { categories, siteDrawingParties };
  }

  // Brief section 3: Excel export of the register. Same WHERE clause as
  // listDrawings() (every filter the Hub's search/filter bar supports
  // applies here too), but every matching row, never just the current
  // page; the register is a persistent record, and a document controller
  // exporting it for a client/consultant needs the whole filtered set,
  // not whatever happened to be on screen.
  async exportRegister(companyId: string, projectId: string, rawFilters: Omit<SiteDrawingFilters, 'page' | 'perPage'>): Promise<{ buffer: Buffer; filename: string }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const filters = this.normalizeFilters(rawFilters);

    const [project, rows] = await this.db.withTenant(companyId, async (sql) => {
      const [projectRow] = await sql<{ name: string; code: string | null }[]>`
        SELECT name, code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
      `;
      const groups = await this.filterByParty(sql, projectId, filters, filterLogicalDrawings(
        groupLogicalDrawings(await loadRegisterMembers(sql, projectId, filters.search ?? null, filters.documentCategory)), filters));
      const fetched = groups.length ? await this.loadDrawingRows(sql, projectId, groups.map((g) => g.representative.id)) : [];
      const byId = new Map(fetched.map((r) => [r.id, r]));
      const drawingRows = groups.map((g) => byId.get(g.representative.id)!);
      return [projectRow, drawingRows] as const;
    });

    const registerRows: SiteDrawingRegisterRow[] = rows.map((row) => ({
      drawingNumber: row.drawingNumber,
      drawingTitle: row.drawingTitle,
      discipline: row.discipline ?? parseDisciplineFromDrawingNumber(row.drawingNumber),
      buildingOrZone: row.buildingOrZone ?? undefined,
      floorOrLevel: row.floorOrLevel ?? undefined,
      originator: row.originator ?? row.createdByName ?? undefined,
      responsibleSubcontractor: row.responsibleSubcontractor ?? undefined,
      revisionNumber: row.revisionId ? row.revisionNumber : undefined,
      workflowStatus: row.currentWorkflowStatus,
      documentClassification: row.revisionId ? row.documentClassification : 'CONSTRUCTION',
      isSuperseded: row.currentIsSuperseded,
      sourceProvider: row.sourceProvider,
      issueDate: row.issueDate ?? undefined,
      lastVerifiedAt: row.lastVerifiedAt ?? undefined,
      extractionStatus: row.revisionId ? row.extractionStatus : undefined,
      importBatchId: row.importBatchId ?? undefined,
      contractorName: row.contractorName ?? undefined,
      submittedBy: row.submissionType === 'main_contractor' ? 'Main Contractor' : row.submissionType === 'subcontractor' ? 'Subcontractor' : undefined,
    }));

    const projectLabel = project ? (project.code ? `${project.name} (${project.code})` : project.name) : 'Project';
    const category = filters.documentCategory ?? 'SITE_DRAWING';
    const buffer = await buildSiteDrawingRegisterWorkbookBuffer(registerRows, projectLabel, category);
    const date = new Date().toISOString().slice(0, 10);
    const slug = category === 'SITE_DRAWING' ? 'drawing-register' : `${DOCUMENT_CATEGORY_RULES[category].label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-register`;
    const filename = `${(project?.code ?? slug).replace(/[^a-z0-9-]+/gi, '-')}-${slug}-${date}.xlsx`;
    return { buffer: Buffer.from(buffer), filename };
  }

  async getDrawing(companyId: string, projectId: string, drawingId: string): Promise<SiteDrawingWithCurrentRevision> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      // The contractor's current name comes with the row (same query), for the detail view and shared links.
      const [drawing] = await sql<SiteDrawingRow[]>`
        SELECT d.*, (SELECT pc.name FROM project_contractors pc WHERE pc.id = d.contractor_id) AS contractor_name
        FROM site_drawings d WHERE d.id = ${drawingId} AND d.project_id = ${projectId}`;
      if (!drawing) throw new NotFoundException(`Drawing ${drawingId} not found.`);
      const revision = drawing.currentRevisionId
        ? (await sql<SiteDrawingRevisionRow[]>`SELECT * FROM site_drawing_revisions WHERE id = ${drawing.currentRevisionId}`)[0]
        : undefined;
      return { ...toSiteDrawing(drawing), currentRevision: revision ? toSiteDrawingRevision(revision) : null };
    });
  }

  // Projects Documents Hub: a material, calculation or method statement submitted under the wrong contractor is
  // moved, not re-uploaded. The row keeps its id, so revision history, share links and QR codes stay with it. The
  // new contractor must be on this project, active and of the right party (resolveDocumentScope; the database checks
  // it again through the composite key), and the move is refused when the new contractor already has a document with
  // this number in this category (the identity rule, claimed under the same lock as an upload).
  async changeDocumentContractor(
    companyId: string, projectId: string, drawingId: string, userId: string, dto: { contractorId: string; submissionType?: ContractorPartyType },
  ): Promise<SiteDrawingWithCurrentRevision> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [existing] = await this.db.withTenant(companyId, (sql) => sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}`);
    if (!existing) throw new NotFoundException(`Document ${drawingId} not found.`);
    const category = existing.documentCategory ?? 'SITE_DRAWING';
    if (category === 'SITE_DRAWING') throw new BadRequestException('Site Drawings have no contractor to change.');
    const scope = await this.resolveDocumentScope(companyId, projectId, {
      documentCategory: category, contractorId: dto.contractorId,
      submissionType: dto.submissionType ?? existing.submissionType ?? undefined, discipline: existing.discipline ?? undefined,
    });
    if (scope.contractorId === existing.contractorId && scope.submissionType === existing.submissionType) {
      return this.getDrawing(companyId, projectId, drawingId);
    }
    await this.db.withTenant(companyId, async (sql) => {
      await claimDrawingNumber(sql, projectId, existing.drawingNumber, drawingId, scope);
      await sql`UPDATE site_drawings SET contractor_id = ${scope.contractorId}, submission_type = ${scope.submissionType}, updated_at = now()
        WHERE id = ${drawingId} AND project_id = ${projectId}`;
      await sql`
        INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, resource_label, changes, source)
        VALUES (${companyId}, ${projectId}, ${userId}, 'site_drawing.contractor_changed', 'site_drawing', ${drawingId}, ${existing.drawingNumber},
                ${sql.json({ contractorId: { from: existing.contractorId ?? null, to: scope.contractorId }, submissionType: { from: existing.submissionType ?? null, to: scope.submissionType } })}, 'api')`;
    }).catch((err) => rethrowAsDuplicateDrawingNumber(err, existing.drawingNumber));
    return this.getDrawing(companyId, projectId, drawingId);
  }

  // An authorized user's correction of a drawing already sitting in the
  // main register -- not a pending-review item, just a plain mistake the
  // extractor made that nobody caught until later. Same correction
  // capability SiteDrawingImportService.resolveReview() already offers,
  // made reachable outside the Review Queue (that flow only ever sees a
  // revision while its extractionStatus is NEEDS_REVIEW/CONFLICT; once
  // promoted into the register there was previously no way back in).
  // COALESCE keeps every omitted field exactly as it was, same pattern
  // resolveReview() itself uses.
  async updateDrawing(companyId: string, projectId: string, drawingId: string, dto: UpdateSiteDrawingDto): Promise<SiteDrawingWithCurrentRevision> {
    const meta = (['discipline', 'originator', 'buildingOrZone', 'floorOrLevel', 'responsibleSubcontractor'] as const).filter(k => dto[k] !== undefined);
    if (dto.drawingNumber === undefined && dto.drawingTitle === undefined && dto.revisionNumber === undefined && meta.length === 0 && dto.submissionType === undefined) {
      throw new BadRequestException('Provide at least one field to update.');
    }
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const [drawing] = await sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}`;
      if (!drawing) throw new NotFoundException(`Drawing ${drawingId} not found.`);
      const category = drawing.documentCategory ?? 'SITE_DRAWING';
      if (dto.submissionType !== undefined && category !== 'SITE_DRAWING') throw new BadRequestException('Who submitted a document of this category is fixed by its contractor and cannot be changed here.');
      // A rename is checked within the document's own identity scope (migration 131); category never changes.
      const scope: DocumentIdentityScope = { documentCategory: category, contractorId: category === 'SITE_DRAWING' ? null : (drawing.contractorId ?? null) };
      if (dto.drawingNumber !== undefined) await claimDrawingNumber(sql, projectId, dto.drawingNumber, drawingId, scope);
      let discipline = dto.discipline;
      if (category !== 'SITE_DRAWING' && dto.discipline !== undefined) {
        const rule = DOCUMENT_CATEGORY_RULES[category];
        const tab = disciplineTabFor(dto.discipline);
        if (!dto.discipline || !rule.disciplines.includes(tab)) {
          throw new BadRequestException(`${rule.label} are filed under ${rule.disciplines.map((t) => DISCIPLINE_TAB_LABELS[t]).join(' or ')}.`);
        }
        discipline = DISCIPLINE_TAB_LABELS[tab];
      }

      const [updated] = await sql<SiteDrawingRow[]>`
        UPDATE site_drawings SET
          drawing_number = COALESCE(${dto.drawingNumber ?? null}, drawing_number),
          drawing_title = COALESCE(${dto.drawingTitle ?? null}, drawing_title),
          discipline = CASE WHEN ${discipline !== undefined} THEN ${(discipline ?? '').trim() || null} ELSE discipline END,
          originator = CASE WHEN ${dto.originator !== undefined} THEN ${(dto.originator ?? '').trim() || null} ELSE originator END,
          building_or_zone = CASE WHEN ${dto.buildingOrZone !== undefined} THEN ${(dto.buildingOrZone ?? '').trim() || null} ELSE building_or_zone END,
          floor_or_level = CASE WHEN ${dto.floorOrLevel !== undefined} THEN ${(dto.floorOrLevel ?? '').trim() || null} ELSE floor_or_level END,
          responsible_subcontractor = CASE WHEN ${dto.responsibleSubcontractor !== undefined} THEN ${(dto.responsibleSubcontractor ?? '').trim() || null} ELSE responsible_subcontractor END,
          submission_type = CASE WHEN ${dto.submissionType !== undefined} THEN ${dto.submissionType === 'subcontractor' ? 'subcontractor' : null} ELSE submission_type END,
          updated_at = now()
        WHERE id = ${drawingId} RETURNING *
      `;

      const revision = updated.currentRevisionId
        ? (dto.revisionNumber
          ? (await sql<SiteDrawingRevisionRow[]>`
              UPDATE site_drawing_revisions SET revision_number = ${dto.revisionNumber}, updated_at = now()
              WHERE id = ${updated.currentRevisionId} RETURNING *
            `)[0]
          : (await sql<SiteDrawingRevisionRow[]>`SELECT * FROM site_drawing_revisions WHERE id = ${updated.currentRevisionId}`)[0])
        : undefined;

      return { ...toSiteDrawing(updated), currentRevision: revision ? toSiteDrawingRevision(revision) : null };
    }).catch((err) => rethrowAsDuplicateDrawingNumber(err, dto.drawingNumber ?? ''));
  }

  // Deletes the drawing itself, not just a revision -- the register entry
  // and its ENTIRE revision history, for cleanup of test data, unlike
  // addRevision()'s supersede-don't-delete model for ordinary use.
  // site_drawing_revisions.drawing_id -> site_drawings(id) ON DELETE
  // CASCADE (migration 072) removes every revision and, in turn, every
  // site_drawing_offline_package referencing them, in the same statement;
  // site_drawings.current_revision_id -> site_drawing_revisions(id) is NO
  // ACTION but never blocks this, since the row carrying that column is
  // itself being deleted, not surviving with a dangling pointer. Only the
  // S3 objects behind each revision's storage_key need separate cleanup
  // (an external-provider revision has none, hence deleteIfExists).
  async delete(companyId: string, projectId: string, drawingId: string): Promise<void> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const result = await this.db.withTenant(companyId, async (sql) => {
      const revisions = await sql<{ storageKey: string | null }[]>`
        SELECT storage_key FROM site_drawing_revisions WHERE drawing_id = ${drawingId} AND project_id = ${projectId}
      `;
      const deleteResult = await sql`
        DELETE FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
      `;
      return { revisions, deleteResult };
    });
    if (result.deleteResult.count === 0) throw new NotFoundException(`Drawing ${drawingId} not found.`);

    const keys = result.revisions.map(r => r.storageKey).filter((k): k is string => Boolean(k));
    void deleteInBackground(keys, k => this.storage.deleteIfExists(k), this.logger);
  }

  async bulkDelete(companyId: string, projectId: string, drawingIds: string[]): Promise<{ deleted: number; failed: number; failures: BulkFailure[] }> {
    let deleted = 0;
    const failures: BulkFailure[] = [];
    for (const id of drawingIds) {
      try {
        await this.delete(companyId, projectId, id);
        deleted++;
      } catch (err) {
        failures.push(this.bulkFailure('delete', id, err));
      }
    }
    return { deleted, failed: failures.length, failures };
  }

  // One entry per failed id in a bulk operation. A refusal (403/404/400) is
  // reported with its own message; anything else is a server fault, logged
  // with its cause and reported generically.
  private bulkFailure(operation: string, id: string, err: unknown): BulkFailure {
    if (err instanceof HttpException) return { id, reason: err.message };
    this.logger.error(`Bulk ${operation} failed for drawing ${id}: ${errorMessage(err)}`);
    return { id, reason: 'Unexpected error; see server logs.' };
  }

  async listRevisions(companyId: string, projectId: string, drawingId: string): Promise<SiteDrawingRevision[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      // History of the LOGICAL drawing: the revisions of every legacy row that shares this number are one history.
      const group = await resolveLogicalGroup(sql, projectId, drawingId);
      const ids = group?.memberDrawingIds ?? [drawingId];
      const rows = await sql<SiteDrawingRevisionRow[]>`
        SELECT * FROM site_drawing_revisions WHERE drawing_id = ANY(${ids}::uuid[]) AND project_id = ${projectId} ORDER BY created_at DESC
      `;
      const consolidated = (group?.memberDrawingIds.length ?? 1) > 1;
      return rows.map((r) => {
        const dto = toSiteDrawingRevision(r);
        // Only the logical current revision may present as current; a legacy row's own "current" revision is history.
        return consolidated && r.id !== group!.logicalCurrentRevisionId ? { ...dto, isSuperseded: true } : dto;
      });
    });
  }

  // Short-lived, scoped download link for an authenticated, authorized
  // request only (section 9: never a persistent unrestricted signed URL).
  // Authorization is enforced by the controller's own guard + this
  // project-membership assertion; possessing a revisionId alone is never
  // sufficient (it's resolved through the project it actually belongs to).
  //
  // `purpose` splits the one URL this always was into what the spec
  // actually asks for two different things: 'view' (default) backs the
  // in-browser PDF viewer, which must keep working on a superseded
  // revision (section 7/8 require the watermark + history to stay
  // reachable there); 'download' backs an explicit save-the-file action
  // (today: "Download for offline") and is the one the spec means by
  // "no original PDF download through Reality Capture" for a superseded
  // revision -- enforced here, not by hiding the button, and not
  // bypassable by reusing a URL minted before the drawing was superseded
  // (each call re-checks current status; the signed URL itself still
  // expires on its own short TTL regardless).
  //
  // Audited explicitly (writeAccessAudit below) rather than relying on
  // AuditInterceptor; this is a GET route (read, by design: issuing a
  // download URL doesn't change anything), and the interceptor only covers
  // mutating methods. Section 9's "audit events for document access,
  // download" needs this logged regardless of HTTP verb.
  async getAuthorizedDownloadUrl(
    companyId: string, projectId: string, userId: string, revisionId: string, purpose: 'view' | 'download' = 'view', companyRole?: CompanyRole,
  ): Promise<{ url: string; expiresInSeconds: number; workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; watermarked: boolean; m4ReleaseStatus?: M4ReleaseStatus | null; edarStamp?: 'released' | 'pending' }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    // The document's category comes with the revision (same query), because the stamp wording depends on it.
    const [revision] = await this.db.withTenant(companyId, sql => sql<(SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null })[]>`
      SELECT r.*, d.document_category FROM site_drawing_revisions r
      LEFT JOIN site_drawings d ON d.id = r.drawing_id
      WHERE r.id = ${revisionId} AND r.project_id = ${projectId}
    `);
    if (!revision) throw new NotFoundException(`Revision ${revisionId} not found.`);

    // A revision kept as "current" by a legacy duplicate row, while another row of the same drawing number holds a
    // newer current revision, is superseded for access purposes (view-only, watermarked) like any other history.
    if (!revision.isSuperseded) {
      const group = await this.db.withTenant(companyId, sql => resolveLogicalGroup(sql, projectId, revision.drawingId));
      if (group && group.memberDrawingIds.length > 1 && group.logicalCurrentRevisionId !== revision.id) revision.isSuperseded = true;
    }

    // A Word, Excel or PowerPoint file cannot carry the watermark a superseded PDF gets. For those, the viewer shows a
    // clear SUPERSEDED banner (isSuperseded is returned), and the file itself can be downloaded only by the roles that
    // may download drawings (approved 22 Dec 2026). Every other superseded file keeps the rule below.
    const nonPdf = Boolean(revision.storageKey) && fileExtensionOf(revision.storageKey) !== 'pdf';

    // Engineering Drawing Assurance & Release (Site Drawings, Moe 24 Dec 2026): a download needs an authorised M4
    // Engineering release for the Construction Team and anyone without engineering access; a consultant's Code A/B alone
    // never makes a drawing downloadable. Other categories keep the Construction Team's approved-copies-only rule.
    // Checked here so the single download, the bulk ZIP, the package PDF, offline packages and share links all get the
    // same rule. A call with no role is the server's own internal fetch (a share link's source file), never a user.
    const governed = isEdarGoverned(revision.documentCategory);
    if (purpose === 'download' && companyRole) {
      const reason = governed
        ? documentDownloadBlockReason(companyRole, revision, revision.documentCategory)
        : downloadsApprovedOnlyByRole(companyRole) ? drawingDownloadBlockReason(companyRole, revision) : null;
      if (reason) throw new ForbiddenException(reason);
    }
    if (revision.isSuperseded && nonPdf) {
      if (purpose === 'download' && (!companyRole || !canDownloadDrawingPdfByRole(companyRole))) {
        throw new ForbiddenException('This file has been superseded. Only a Technical Coordinator, Technical Manager or administrator can download it; anyone can view it in the browser.');
      }
      const url = await this.storage.getReadUrl(revision.storageKey as string, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision);
      await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id, purpose === 'download' ? 'site_drawing.downloaded' : 'site_drawing.viewed_superseded');
      return { url, expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision, workflowStatus: revision.workflowStatus, isSuperseded: true, watermarked: false };
    }

    if (purpose === 'download' && revision.isSuperseded) {
      throw new ForbiddenException('This revision has been superseded and can no longer be downloaded through Reality Capture. View it in the browser, or open the current revision to download.');
    }

    // EDAR: a current Site Drawing is handed out only as a controlled, stamped copy: GREEN (released) or AMBER (pending)
    // on download; AMBER as the viewing copy for anyone who may not download an unreleased drawing (a view URL IS the
    // file). Never the unstamped original to those people.
    if (governed && !revision.isSuperseded && (purpose === 'download' || (companyRole && edarViewNeedsPendingCopy(companyRole, revision)))) {
      const edar = await this.getEdarStampedUrl(companyId, projectId, revision);
      await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id,
        purpose === 'download' ? 'site_drawing.downloaded' : 'site_drawing.viewed_pending_release');
      return { url: edar.url, expiresInSeconds: edar.expiresInSeconds, workflowStatus: revision.workflowStatus, isSuperseded: false,
        watermarked: true, m4ReleaseStatus: revision.m4ReleaseStatus as M4ReleaseStatus | null, edarStamp: edar.kind };
    }

    // A superseded revision is never handed out as its original file: not as a download, not as a "view" URL
    // (a view URL IS the file: whoever receives it can save it). It is served only as a separate, server-generated
    // copy with the SUPERSEDED / NOT FOR CONSTRUCTION watermark written into every page. If that copy cannot be
    // produced the request fails; it never falls back to the unmarked original.
    const { url, expiresInSeconds } = revision.isSuperseded
      ? await this.getSupersededViewingCopyUrl(companyId, projectId, revision)
      : purpose === 'download'
        ? await this.getStampedDownloadUrl(companyId, projectId, revision)
        : revision.storageKey
          ? { url: await this.storage.getReadUrl(revision.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision }
          : await this.getAuthorizedFileFromSource(companyId, projectId, revision);

    await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id, purpose === 'download' ? 'site_drawing.downloaded' : revision.isSuperseded ? 'site_drawing.viewed_superseded' : 'site_drawing.viewed');
    return { url, expiresInSeconds, workflowStatus: revision.workflowStatus, isSuperseded: revision.isSuperseded, watermarked: revision.isSuperseded, m4ReleaseStatus: (revision.m4ReleaseStatus ?? null) as M4ReleaseStatus | null };
  }

  // The EDAR copy of a current Site Drawing: GREEN with reviewer, release date, revision and reference once M4
  // Engineering released it; AMBER "PENDING REVIEW / NOT RELEASED FOR CONSTRUCTION" otherwise. Generated once per
  // (revision, file content, release) and cached under its own key; the original is only read. Fails closed.
  async getEdarStampedUrl(
    companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null },
  ): Promise<{ url: string; expiresInSeconds: number; kind: 'released' | 'pending' }> {
    const bytes = await this.buildEdarCopy(companyId, projectId, revision);
    return { url: await this.storage.getReadUrl(bytes.key, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision, kind: bytes.kind };
  }

  // Same copy, as bytes (share links stream it). Returns the cache key too.
  async buildEdarCopy(
    companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null },
  ): Promise<{ key: string; kind: 'released' | 'pending'; bytes: Buffer | null }> {
    const release = isEdarReleased({ workflowStatus: revision.workflowStatus, isSuperseded: revision.isSuperseded, m4ReleaseStatus: revision.m4ReleaseStatus as M4ReleaseStatus | null })
      ? await this.db.withTenant(companyId, (sql) => loadActiveRelease(sql, revision.id))
      : null;
    const stamp = edarStamp(release, revision.revisionNumber);
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    const tag = release ? `released-${release.releaseRef.replace(/[^A-Za-z0-9]+/g, '-')}` : 'pending';
    const key = `${companyId}/derived/${projectId}/edar-${revision.id}-${fingerprint}-${tag}.pdf`;
    if ((await this.storage.getObjectSize(key)) !== null) return { key, kind: stamp.kind, bytes: null };
    if (revision.storageKey && fileExtensionOf(revision.storageKey) !== 'pdf') {
      throw new ForbiddenException('This file cannot carry the M4 Engineering stamp, so it is not handed out until it is released as a PDF.');
    }
    let original: Buffer;
    try {
      if (revision.storageKey) {
        original = await this.storage.download(revision.storageKey);
      } else {
        const source = await this.getAuthorizedFileFromSource(companyId, projectId, revision);
        const res = await fetch(source.url, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`source responded ${res.status}`);
        original = Buffer.from(await res.arrayBuffer());
      }
    } catch (err) {
      this.logger.warn(`EDAR copy of revision ${revision.id} could not read its file: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The drawing file could not be retrieved. Try again.');
    }
    try {
      const stamped = await buildEdarStampedCopy(original, stamp, stampDateLabel(revisionUploadDate(revision)));
      await this.storage.upload(key, stamped, 'application/pdf');
      return { key, kind: stamp.kind, bytes: stamped };
    } catch (err) {
      this.logger.warn(`EDAR stamped copy for revision ${revision.id} failed: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The stamped copy of this drawing could not be prepared, so it is not handed out. Try again.');
    }
  }

  // The watermarked viewing copy lives under its own key and is generated once per (revision, file content);
  // the original object is only ever read. A revision synced from an external source with no local file is
  // fetched through its adapter's short-lived URL, server-side, and stamped the same way.
  private async getSupersededViewingCopyUrl(companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null }): Promise<{ url: string; expiresInSeconds: number }> {
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    // Drawings keep their existing cache key; other categories carry their own wording, so their copies are kept apart.
    const wording = revision.documentCategory && revision.documentCategory !== 'SITE_DRAWING' ? '-not-for-use' : '';
    const copyKey = `${companyId}/derived/${projectId}/superseded-view-${revision.id}-${fingerprint}${wording}.pdf`;
    if ((await this.storage.getObjectSize(copyKey)) === null) {
      const [drawing] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${revision.drawingId} AND project_id = ${projectId}`);
      let original: Buffer;
      try {
        if (revision.storageKey) {
          original = await this.storage.download(revision.storageKey);
        } else {
          const source = await this.getAuthorizedFileFromSource(companyId, projectId, revision);
          const res = await fetch(source.url, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
          if (!res.ok) throw new Error(`source responded ${res.status}`);
          original = Buffer.from(await res.arrayBuffer());
        }
        const copy = await buildSupersededViewingCopy(original, {
          drawingNumber: drawing?.drawingNumber ?? '', revisionNumber: revision.revisionNumber, line2: supersededWatermarkLine(revision.documentCategory ?? (drawing?.documentCategory as DocumentCategory | undefined)),
        });
        await this.storage.upload(copyKey, copy, 'application/pdf');
      } catch (err) {
        this.logger.warn(`Superseded viewing copy for revision ${revision.id} failed: ${errorMessage(err)}`);
        throw new ServiceUnavailableException('The watermarked view of this superseded revision could not be prepared, so it is not shown. Try again, or open the current revision.');
      }
    }
    return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingSupersededCopy), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingSupersededCopy };
  }

  // A DOWNLOAD of a current revision is a generated copy carrying the same status stamp the viewer shows, plus the
  // date the revision was uploaded (Moe, 24 Dec 2026: the document's own date, never the download day). The stored
  // original is only read. The copy is cached per (revision, file content, status, upload day).
  // A PDF that cannot be stamped fails the request; it never falls back to the unstamped original. A file that is
  // not a PDF at all cannot carry the stamp and is handed out as it is.
  private async getStampedDownloadUrl(companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null }): Promise<{ url: string; expiresInSeconds: number }> {
    const overlay = siteDrawingOverlay({ workflowStatus: revision.workflowStatus, isSuperseded: false, documentClassification: revision.documentClassification }, revision.documentCategory);
    const uploadedOn = revisionUploadDate(revision);
    const day = uploadedOn.toISOString().slice(0, 10);
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    const statusKey = overlay.label.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    // "-up" marks copies that carry the upload date, so a copy cached under the old download-date stamp is never served.
    const copyKey = `${companyId}/derived/${projectId}/download-${revision.id}-${fingerprint}-${statusKey}-up${day}.pdf`;
    if ((await this.storage.getObjectSize(copyKey)) !== null) {
      return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision };
    }
    let original: Buffer;
    try {
      if (revision.storageKey) {
        original = await this.storage.download(revision.storageKey);
      } else {
        const source = await this.getAuthorizedFileFromSource(companyId, projectId, revision);
        const res = await fetch(source.url);
        if (!res.ok) throw new Error(`source responded ${res.status}`);
        original = Buffer.from(await res.arrayBuffer());
      }
    } catch (err) {
      this.logger.warn(`Download of revision ${revision.id} could not read its file: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The drawing file could not be retrieved for download. Try again.');
    }
    if (original.subarray(0, 5).toString('latin1') !== '%PDF-') {
      // Not a PDF: nothing to stamp. Same file the viewer would get.
      return revision.storageKey
        ? { url: await this.storage.getReadUrl(revision.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision }
        : await this.getAuthorizedFileFromSource(companyId, projectId, revision);
    }
    try {
      const stamped = await buildStampedDownloadCopy(original, overlay, uploadedOn);
      await this.storage.upload(copyKey, stamped, 'application/pdf');
    } catch (err) {
      this.logger.warn(`Stamped download copy for revision ${revision.id} failed: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The stamped copy of this drawing could not be prepared, so it is not downloaded. Try again.');
    }
    return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision };
  }

  // Bulk download from the register: the CURRENT revision of each selected drawing, each exactly as a single
  // "Download PDF" would hand it out (stamped copy, access audited per file), in one ZIP. The caller's role is
  // checked by the controller. Limits keep one request from exhausting memory: at most BULK_DOWNLOAD_MAX_DRAWINGS
  // drawings and BULK_DOWNLOAD_MAX_BYTES in total; anything left out is listed in NOT_INCLUDED.txt, never silently dropped.
  async bulkDownloadCurrent(companyId: string, projectId: string, userId: string, ids: string[], companyRole?: CompanyRole): Promise<{ buffer: Buffer; filename: string; included: number; skipped: number }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) throw new BadRequestException('Select at least one drawing.');
    if (unique.length > BULK_DOWNLOAD_MAX_DRAWINGS) throw new BadRequestException(`Select at most ${BULK_DOWNLOAD_MAX_DRAWINGS} drawings per download.`);
    const rows = await this.db.withTenant(companyId, sql => sql<{ id: string; drawingNumber: string; revisionId: string | null; revisionNumber: string | null }[]>`
      SELECT d.id, d.drawing_number, r.id AS revision_id, r.revision_number, r.storage_key
      FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
      WHERE d.project_id = ${projectId} AND d.id = ANY(${unique}::uuid[])
    `);
    const byId = new Map(rows.map(r => [r.id, r]));
    const zip = new JSZip();
    const skipped: string[] = [];
    const usedNames = new Set<string>();
    let total = 0;
    for (const id of unique) {
      const row = byId.get(id);
      if (!row) { skipped.push(`${id}: drawing not found in this project`); continue; }
      const label = `${row.drawingNumber}${row.revisionNumber ? ` Rev ${row.revisionNumber}` : ''}`;
      if (!row.revisionId) { skipped.push(`${label}: no revision on file`); continue; }
      try {
        const { url } = await this.getAuthorizedDownloadUrl(companyId, projectId, userId, row.revisionId, 'download', companyRole);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`storage responded ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (total + bytes.length > BULK_DOWNLOAD_MAX_BYTES) { skipped.push(`${label}: skipped, the download would exceed ${Math.round(BULK_DOWNLOAD_MAX_BYTES / 1024 / 1024)} MB. Download it on its own.`); continue; }
        total += bytes.length;
        const base = `${row.drawingNumber}${row.revisionNumber ? `_Rev-${row.revisionNumber}` : ''}`.replace(/[^A-Za-z0-9._ -]+/g, '_');
        const ext = fileExtensionOf((row as { storageKey?: string | null }).storageKey) || 'pdf';
        let name = `${base}.${ext}`;
        for (let n = 2; usedNames.has(name.toLowerCase()); n += 1) name = `${base} (${n}).${ext}`;
        usedNames.add(name.toLowerCase());
        zip.file(name, bytes);
      } catch (err) {
        skipped.push(`${label}: ${err instanceof ForbiddenException || err instanceof NotFoundException ? (err as Error).message : 'could not be prepared, try again'}`);
      }
    }
    const included = Object.keys(zip.files).length;
    if (skipped.length) zip.file('NOT_INCLUDED.txt', `These selected drawings are not in this ZIP:\r\n\r\n${skipped.join('\r\n')}\r\n`);
    if (included === 0 && skipped.length) throw new BadRequestException(`Nothing could be downloaded: ${skipped.join('; ')}`);
    // PDFs are already compressed: store them as they are.
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
    const stamp = new Date().toISOString().slice(0, 10);
    return { buffer, filename: `drawings_${stamp}.zip`, included, skipped: skipped.length };
  }

  // A whole package as ONE PDF: the current revision of each drawing, as the same stamped copy the single download
  // gives, behind a contents page (Moe, 24 Dec 2026). Each drawing goes through getAuthorizedDownloadUrl(), so the
  // Construction Team still gets approved (Code A/B) stamped PDFs only, and every access is audited. Anything left
  // out (not approved for this role, not a PDF, too large) is named on the contents page, never silently dropped.
  async mergedPdfCurrent(
    companyId: string, projectId: string, userId: string, ids: string[], packageName: string, companyRole?: CompanyRole,
  ): Promise<{ buffer: Buffer; filename: string; included: number; excluded: { label: string; reason: string }[] }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) throw new BadRequestException('This package has no drawings to download.');
    if (unique.length > MERGED_PDF_MAX_DRAWINGS) {
      throw new BadRequestException(`This package has ${unique.length} drawings; one merged PDF can hold at most ${MERGED_PDF_MAX_DRAWINGS}. Download its drawings in smaller selections.`);
    }
    const { rows, projectName } = await this.db.withTenant(companyId, async (sql) => {
      const rows = await sql<{ id: string; drawingNumber: string; drawingTitle: string | null; revisionId: string | null; revisionNumber: string | null; storageKey: string | null }[]>`
        SELECT d.id, d.drawing_number, d.drawing_title, r.id AS revision_id, r.revision_number, r.storage_key
        FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
        WHERE d.project_id = ${projectId} AND d.id = ANY(${unique}::uuid[])
      `;
      const [p] = await sql<{ name: string }[]>`SELECT name FROM projects WHERE id = ${projectId}`;
      return { rows, projectName: p?.name ?? null };
    });
    const byId = new Map(rows.map(r => [r.id, r]));
    const parts: MergedPackagePart[] = [];
    const excluded: { label: string; reason: string }[] = [];
    let total = 0;
    for (const id of unique) {
      const row = byId.get(id);
      if (!row) continue;
      const label = `${row.drawingNumber}${row.revisionNumber ? ` Rev ${row.revisionNumber}` : ''}`;
      if (!row.revisionId) { excluded.push({ label, reason: 'no revision on file' }); continue; }
      if (row.storageKey && fileExtensionOf(row.storageKey) !== 'pdf') { excluded.push({ label, reason: `a ${fileExtensionOf(row.storageKey).toUpperCase() || 'non-PDF'} file, download it on its own` }); continue; }
      try {
        const { url } = await this.getAuthorizedDownloadUrl(companyId, projectId, userId, row.revisionId, 'download', companyRole);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`storage responded ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (total + bytes.length > MERGED_PDF_MAX_BYTES) { excluded.push({ label, reason: `left out, the file would pass ${Math.round(MERGED_PDF_MAX_BYTES / 1024 / 1024)} MB; download it on its own` }); continue; }
        total += bytes.length;
        parts.push({ drawingNumber: row.drawingNumber, revisionNumber: row.revisionNumber, title: row.drawingTitle, bytes });
      } catch (err) {
        excluded.push({ label, reason: err instanceof ForbiddenException || err instanceof NotFoundException || err instanceof BadRequestException ? (err as Error).message : 'could not be prepared, try again' });
      }
    }
    if (parts.length === 0) {
      throw new BadRequestException(`Nothing in this package could be downloaded: ${excluded.map(e => `${e.label}: ${e.reason}`).join('; ')}`);
    }
    const merged = await buildMergedPackagePdf({ packageName, projectName, parts, excluded });
    const base = packageName.replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'drawing-package';
    return { buffer: merged.buffer, filename: `${base}_${new Date().toISOString().slice(0, 10)}.pdf`, included: merged.included, excluded: merged.excluded };
  }

  // The "not stored locally" branch above: resolves the revision's own
  // drawing (for its sourceProvider + sourceFileId) and asks that
  // provider's adapter for a short-lived URL to the file itself
  // (revision.sourceRevisionId, when set, asks for that specific
  // historical version rather than the current one; see
  // DrawingSourceAdapter's own comment).
  private async getAuthorizedFileFromSource(companyId: string, projectId: string, revision: SiteDrawingRevisionRow): Promise<{ url: string; expiresInSeconds: number }> {
    const [drawing] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`
      SELECT * FROM site_drawings WHERE id = ${revision.drawingId} AND project_id = ${projectId}
    `);
    if (!drawing) throw new NotFoundException(`Drawing ${revision.drawingId} not found.`);

    const adapter = this.adapters.resolve(drawing.sourceProvider);
    if (!adapter?.getAuthorizedFile) {
      throw new BadRequestException('This revision has no locally stored file and its source does not support a proxied download — open it at the source instead.');
    }
    return adapter.getAuthorizedFile(companyId, projectId, drawing.sourceFileId, revision.sourceRevisionId ?? undefined);
  }

  // Supplements, does not replace, AuditInterceptor's generic coverage of
  // mutating routes; mirrors RfisService.writeRfiAudit()'s own pattern
  // for the same reason (a GET-based access the interceptor can't see).
  private async writeAccessAudit(companyId: string, projectId: string, userId: string, resourceType: string, resourceId: string, action: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, source)
      VALUES (${companyId}, ${projectId}, ${userId}, ${action}, ${resourceType}, ${resourceId}, 'api')
    `);
  }

  // ── Workflow status (document-control decisions; gated by the
  // 'approve' category action in the controller, stricter than 'edit') ────

  async setWorkflowStatus(companyId: string, projectId: string, drawingId: string, revisionId: string, status: SiteDrawingWorkflowStatus, userId?: string, batchId?: string): Promise<SiteDrawingRevision> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const { revision } = await this.db.withTenant(companyId, async (sql) => {
      const before = await snapshotDrawing(sql, drawingId);
      const [updatedRevision] = await sql<SiteDrawingRevisionRow[]>`
        UPDATE site_drawing_revisions SET workflow_status = ${status}, updated_at = now()
        WHERE id = ${revisionId} AND drawing_id = ${drawingId} AND project_id = ${projectId} RETURNING *
      `;
      if (!updatedRevision) throw new NotFoundException(`Revision ${revisionId} not found on drawing ${drawingId}.`);

      const [drawing] = await sql<{ currentRevisionId: string | null; drawingNumber: string; drawingTitle: string }[]>`
        SELECT current_revision_id, drawing_number, drawing_title FROM site_drawings WHERE id = ${drawingId}
      `;
      if (drawing?.currentRevisionId === revisionId) {
        await sql`UPDATE site_drawings SET current_workflow_status = ${status} WHERE id = ${drawingId}`;
      }
      // Recorded in the same transaction: a change to the CURRENT revision's status is an event, an
      // identical status or a historical revision's status is not.
      await recordDrawingChange(sql, before, await snapshotDrawing(sql, drawingId), { companyId, actorUserId: userId ?? null, batchId: batchId ?? null });
      return { revision: updatedRevision, drawingNumber: drawing?.drawingNumber, drawingTitle: drawing?.drawingTitle };
    });

    // The status change was recorded in the same transaction as a change event; the worker notifies the project
    // members. A bulk caller (batchId set) triggers once for the whole batch after it has finished.
    if (!batchId) await this.afterDrawingChanges(companyId);
    return toSiteDrawingRevision(revision);
  }

  // Batch counterpart to setWorkflowStatus(): applies the same
  // document-control decision to every drawing's CURRENT revision across
  // a whole import batch at once (e.g. clearing "Status unknown" on a
  // just-imported set in one action), instead of one drawing at a time.
  // Reuses setWorkflowStatus() per drawing so the update, audit trail and
  // notification stay identical to the single-drawing path; one drawing
  // with no current revision (or not found) just fails that one entry,
  // mirroring bulkDelete()'s own per-item fault isolation.
  async bulkSetWorkflowStatus(
    companyId: string, projectId: string, drawingIds: string[], status: SiteDrawingWorkflowStatus, userId?: string,
  ): Promise<{ updated: number; failed: number; failures: BulkFailure[] }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql<{ id: string; currentRevisionId: string | null }[]>`
      SELECT id, current_revision_id FROM site_drawings WHERE project_id = ${projectId} AND id = ANY(${drawingIds})
    `);
    const currentRevisionIdByDrawing = new Map(rows.map((r) => [r.id, r.currentRevisionId]));

    // One bulk operation = one aggregation group: the worker sends each project member ONE WhatsApp summary
    // (and one grouped in-app item) however many drawings changed, while every drawing keeps its own event.
    const batchId = randomUUID();
    let updated = 0;
    const failures: BulkFailure[] = [];
    for (const drawingId of drawingIds) {
      const revisionId = currentRevisionIdByDrawing.get(drawingId);
      if (!revisionId) {
        failures.push({ id: drawingId, reason: 'Drawing not found, or it has no current revision.' });
        continue;
      }
      try {
        await this.setWorkflowStatus(companyId, projectId, drawingId, revisionId, status, userId, batchId);
        updated++;
      } catch (err) {
        failures.push(this.bulkFailure('workflow status change', drawingId, err));
      }
    }
    // Everything is committed: now (and only now) let the worker deliver this operation's events as one group.
    await this.afterDrawingChanges(companyId, batchId);
    return { updated, failed: failures.length, failures };
  }

  async getSourceHealth(companyId: string, projectId: string): Promise<SiteDrawingSourceHealth> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [lastLog] = await this.db.withTenant(companyId, sql => sql<{ startedAt: string; finishedAt: string | null; status: string | null }[]>`
      SELECT started_at, finished_at, status FROM site_drawing_sync_log
      WHERE project_id = ${projectId} AND source_provider = 'internal'
      ORDER BY started_at DESC LIMIT 1
    `);
    const health = await this.adapters.resolve('internal')!.getSourceHealth(companyId, projectId);
    return {
      provider: 'internal',
      reachable: health.reachable,
      detail: health.detail,
      lastAttemptedSyncAt: lastLog?.startedAt,
      lastSuccessfulSyncAt: lastLog?.status === 'SUCCESS' ? (lastLog.finishedAt ?? undefined) : undefined,
    };
  }

  // ── Offline packages (brief section 8; metadata only; the PDF bytes
  // live in the client's own IndexedDB, never in Postgres) ───────────────

  async startOfflinePackage(companyId: string, userId: string, projectId: string, revisionId: string, companyRole?: CompanyRole): Promise<SiteDrawingOfflinePackage> {
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const [revision] = await sql<(SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null })[]>`
        SELECT r.*, d.document_category FROM site_drawing_revisions r LEFT JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.id = ${revisionId} AND r.project_id = ${projectId}`;
      if (!revision) throw new NotFoundException(`Revision ${revisionId} not found.`);
      if (revision.isSuperseded) throw new ForbiddenException('A superseded revision cannot be downloaded for offline use. Open the current revision instead.');
      // An offline copy is a download: the same EDAR / approved-copies rule as the Download button.
      if (companyRole && isEdarGoverned(revision.documentCategory)) {
        const reason = documentDownloadBlockReason(companyRole, revision, revision.documentCategory);
        if (reason) throw new ForbiddenException(reason);
      }
      if (!revision.offlineEligibility) throw new BadRequestException('This revision is not eligible for offline download.');

      const [pkg] = await sql<SiteDrawingOfflinePackageRow[]>`
        INSERT INTO site_drawing_offline_packages (company_id, user_id, project_id, drawing_id, revision_id, status)
        VALUES (${companyId}, ${userId}, ${projectId}, ${revision.drawingId}, ${revisionId}, 'DOWNLOADING')
        ON CONFLICT (user_id, revision_id) DO UPDATE SET status = 'DOWNLOADING', updated_at = now()
        RETURNING *
      `;
      return toOfflinePackage(pkg);
    });
  }

  // The client reports what actually happened to the download; a
  // 'FAILED' report here is exactly how section 8/10's "a partial or
  // corrupted download is never presented as a complete package" is
  // enforced: the server trusts the client's own integrity check, not a
  // bare "it finished" signal.
  async completeOfflinePackage(companyId: string, userId: string, packageId: string, dto: CompleteOfflinePackageDto): Promise<SiteDrawingOfflinePackage> {
    const [pkg] = await this.db.withTenant(companyId, sql => sql<SiteDrawingOfflinePackageRow[]>`
      UPDATE site_drawing_offline_packages
      SET status = ${dto.status}, content_hash = ${dto.contentHash ?? null}, file_size_bytes = ${dto.fileSizeBytes ?? null},
          downloaded_at = CASE WHEN ${dto.status} = 'COMPLETE' THEN now() ELSE downloaded_at END,
          last_verified_at = now(), updated_at = now()
      WHERE id = ${packageId} AND user_id = ${userId} RETURNING *
    `);
    if (!pkg) throw new NotFoundException(`Offline package ${packageId} not found.`);
    return toOfflinePackage(pkg);
  }

  async listOfflinePackages(companyId: string, userId: string, projectId?: string): Promise<SiteDrawingOfflinePackage[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<SiteDrawingOfflinePackageRow[]>`
      SELECT * FROM site_drawing_offline_packages
      WHERE user_id = ${userId} AND status != 'REMOVED' AND (${projectId ?? null}::uuid IS NULL OR project_id = ${projectId ?? null})
      ORDER BY updated_at DESC
    `);
    return rows.map(toOfflinePackage);
  }

  // Revalidates one offline package against the current register on
  // reconnect (section 8: "revalidate metadata and detect changed,
  // superseded, withdrawn, or revoked documents"). Returns the package's
  // own freshness alongside the revision it was taken from, so the client
  // can show "this offline copy has been superseded" without a second
  // round trip.
  async revalidateOfflinePackage(companyId: string, userId: string, packageId: string): Promise<{ package: SiteDrawingOfflinePackage; revision: SiteDrawingRevision; isStale: boolean }> {
    return this.db.withTenant(companyId, async (sql) => {
      const [pkg] = await sql<SiteDrawingOfflinePackageRow[]>`SELECT * FROM site_drawing_offline_packages WHERE id = ${packageId} AND user_id = ${userId}`;
      if (!pkg) throw new NotFoundException(`Offline package ${packageId} not found.`);
      const [revision] = await sql<SiteDrawingRevisionRow[]>`SELECT * FROM site_drawing_revisions WHERE id = ${pkg.revisionId}`;
      if (!revision) throw new NotFoundException(`Revision for offline package ${packageId} no longer exists.`);

      const isStale = revision.isSuperseded || revision.workflowStatus === 'WITHDRAWN' || !isConfirmedCurrent(revision.workflowStatus, revision.isSuperseded, revision.documentClassification);
      const newStatus: SiteDrawingOfflinePackageStatus = isStale ? 'STALE' : pkg.status;
      const [updated] = await sql<SiteDrawingOfflinePackageRow[]>`
        UPDATE site_drawing_offline_packages SET status = ${newStatus}, last_verified_at = now(), updated_at = now()
        WHERE id = ${packageId} RETURNING *
      `;
      return { package: toOfflinePackage(updated), revision: toSiteDrawingRevision(revision), isStale };
    });
  }

  async removeOfflinePackage(companyId: string, userId: string, packageId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_offline_packages SET status = 'REMOVED', updated_at = now() WHERE id = ${packageId} AND user_id = ${userId}
    `);
  }

  // Clears every offline-package record for a user in this company (section
  // 9: "Clear locally cached protected data when the user signs out or
  // access policy requires it"). Only clears the server-side *record* of
  // what's cached; the client is responsible for actually deleting the
  // IndexedDB bytes on sign-out; see the web app's offline store for that
  // half.
  async clearAllOfflinePackagesForUser(companyId: string, userId: string): Promise<number> {
    const rows = await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_offline_packages SET status = 'REMOVED', updated_at = now()
      WHERE user_id = ${userId} AND status != 'REMOVED' RETURNING id
    `);
    return rows.length;
  }

  // ── Organization mapping (master spec section 4) ────────────────────────

  async listOrgMappings(companyId: string, projectId: string): Promise<SiteDrawingOrgMapping[]> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const rows = await this.db.withTenant(companyId, sql => sql<SiteDrawingOrgMappingRow[]>`
      SELECT * FROM site_drawing_org_mappings WHERE project_id = ${projectId} ORDER BY pattern ASC
    `);
    return rows.map(toOrgMapping);
  }

  async createOrgMapping(
    companyId: string, projectId: string, userId: string, pattern: string, organizationName: string, role: SiteDrawingOrgMappingRole,
  ): Promise<SiteDrawingOrgMapping> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [row] = await this.db.withTenant(companyId, sql => sql<SiteDrawingOrgMappingRow[]>`
      INSERT INTO site_drawing_org_mappings (company_id, project_id, pattern, organization_name, role, created_by)
      VALUES (${companyId}, ${projectId}, ${pattern}, ${organizationName}, ${role}, ${userId})
      ON CONFLICT (project_id, pattern, role) DO UPDATE SET organization_name = EXCLUDED.organization_name
      RETURNING *
    `);
    return toOrgMapping(row);
  }

  async deleteOrgMapping(companyId: string, projectId: string, mappingId: string): Promise<void> {
    await assertProjectInCompany(this.db, companyId, projectId);
    await this.db.withTenant(companyId, sql => sql`
      DELETE FROM site_drawing_org_mappings WHERE id = ${mappingId} AND project_id = ${projectId}
    `);
  }

  // ── Landing dashboard stats (master spec section 10) ────────────────────
  // One pass over the register's status columns, server-side -- the Hub
  // page needs this on first load alongside the filtered list, not a
  // second full client-side scan of whatever page happens to be loaded.
  // Per document category (default Site Drawings: the drawing KPIs, exactly as before migration 131).
  async getDashboardStats(companyId: string, projectId: string, documentCategory?: string): Promise<{
    total: number; currentAuthorized: number; superseded: number; underReview: number;
    newlyReceived: number; requiringAttention: number; recentRevisionActivity: number; pendingReview: number;
  }> {
    const category = this.categoryFilter(documentCategory);
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const groups = groupLogicalDrawings(await loadRegisterMembers(sql, projectId, null, category));
      const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
      const counts = {
        total: groups.length,
        currentAuthorized: groups.filter((g) => ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION'].includes(g.representative.currentWorkflowStatus) && !g.representative.currentIsSuperseded).length,
        superseded: groups.filter((g) => g.representative.currentIsSuperseded).length,
        underReview: groups.filter((g) => g.representative.currentWorkflowStatus === 'UNDER_REVIEW').length,
        newlyReceived: groups.filter((g) => g.firstCreatedAt.getTime() > weekAgo).length,
        requiringAttention: groups.filter((g) => ['UNKNOWN', 'REJECTED', 'WITHDRAWN', 'REVISE_RESUBMIT'].includes(g.representative.currentWorkflowStatus)).length,
      };
      const [{ recentRevisionActivity }] = await sql<{ recentRevisionActivity: string }[]>`
        SELECT count(*) AS "recentRevisionActivity" FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.project_id = ${projectId} AND d.document_category = ${category} AND r.created_at > now() - interval '7 days'
      `;
      // Revisions waiting in the Review Queue (a value to check, or a
      // conflict such as two different files for one revision) need a
      // person, so they count as requiring attention too (user test 19 Dec
      // 2026: one conflict in the queue, 0 requiring attention here).
      const [{ pendingReview }] = await sql<{ pendingReview: string }[]>`
        SELECT count(*) AS "pendingReview" FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.project_id = ${projectId} AND d.document_category = ${category} AND r.extraction_status IN ('NEEDS_REVIEW', 'CONFLICT')
      `;
      return {
        ...counts,
        requiringAttention: counts.requiringAttention + Number(pendingReview),
        pendingReview: Number(pendingReview),
        recentRevisionActivity: Number(recentRevisionActivity),
      };
    });
  }

  // A drawing number identifies a drawing -- it must never collide with
  // ANOTHER drawing already in this project's register, regardless of
  // whether its title or revision also happen to match (a differing
  // title on a repeated number is still invalid: it means the number was
  // mistyped, not that two different drawings may legitimately share
  // one). Scoped case-insensitively and trimmed, so "S-101", "s-101" and
  // " S-101 " are all read as the same number. Project-scoped only (not
  // company-wide): different projects reusing the same numbering
  // convention by coincidence is normal and not a collision.
  //
  // Application-level only, not a DB unique constraint: adding one now
  // would risk failing the migration outright against any project that
  // already has a pre-existing duplicate sitting in its register from
  // before this check existed. This still fully blocks every NEW
  // duplicate from here on, at both the single-drawing register/edit
  // forms (registerDrawing/updateDrawing) and the live frontend check
  // (checkDrawingNumberExists, used as a user types a number) -- the
  // bulk ZIP/PDF import path's own identity-match/conflict-review system
  // is untouched, since that's an existing, more nuanced reconciliation
  // flow, not an unchecked gap like these two forms were.
  async checkDrawingNumberExists(
    companyId: string, projectId: string, drawingNumber: string, excludeDrawingId?: string,
    documentCategory?: string, contractorId?: string,
  ): Promise<{ exists: boolean; existingDrawingId?: string; existingTitle?: string }> {
    const category = this.categoryFilter(documentCategory);
    const scopeContractor = category === 'SITE_DRAWING' ? null : (contractorId && contractorId.trim() !== '' ? contractorId : null);
    await assertProjectInCompany(this.db, companyId, projectId);
    // Outside Site Drawings the number is only meaningful with its contractor: without one, nothing can clash.
    if (category !== 'SITE_DRAWING' && !scopeContractor) return { exists: false };
    const [existing] = await this.db.withTenant(companyId, sql => sql<{ id: string; drawingTitle: string }[]>`
      SELECT id, drawing_title FROM site_drawings
      WHERE project_id = ${projectId} AND document_category = ${category} AND contractor_id IS NOT DISTINCT FROM ${scopeContractor}::uuid AND lower(btrim(regexp_replace(drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g'))) = lower(btrim(regexp_replace(${drawingNumber}::text, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        AND (${excludeDrawingId ?? null}::uuid IS NULL OR id != ${excludeDrawingId ?? null})
    `);
    return existing ? { exists: true, existingDrawingId: existing.id, existingTitle: existing.drawingTitle } : { exists: false };
  }


  // An operational message for ONE person (for example the user who ran an import), not a project broadcast.
  async notifyUser(
    companyId: string, projectId: string, userId: string,
    input: { type: string; title: string; resourceType: string; resourceId: string; priority?: NotificationPriority; oncePerResource?: boolean },
  ): Promise<void> {
    const { oncePerResource, ...notification } = input;
    // oncePerResource: a retried background job (the import runs up to 3
    // attempts) must not tell the same person the same thing twice (user
    // test 19 Dec 2026: one import email delivered twice).
    if (oncePerResource) {
      const [already] = await this.db.withTenant(companyId, sql => sql`
        SELECT 1 FROM notifications
        WHERE company_id = ${companyId} AND user_id = ${userId}
          AND type = ${notification.type} AND resource_id = ${notification.resourceId}
        LIMIT 1
      `);
      if (already) return;
    }
    await this.notifications.create(companyId, { ...notification, category: 'drawing', userId, projectId });
  }

  // ── Per-drawing "Notify me" toggle (watchers) ───────────────────────────
  // Default is unchanged from notifyProjectMembers() above -- every project
  // member is watching every drawing unless they've explicitly muted it
  // (site_drawing_notification_mutes holds only that exception, never a
  // row for the default "watching" state; see migration 088's own
  // comment). A personal preference, not a document-control decision: no
  // RequireCategoryAction gate in the controller, same as
  // NotificationsController's /preferences endpoints.

  async isWatchingDrawing(companyId: string, projectId: string, drawingId: string, userId: string): Promise<boolean> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const [mute] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM site_drawing_notification_mutes WHERE drawing_id = ${drawingId} AND user_id = ${userId}
    `);
    return !mute;
  }

  async setWatchingDrawing(companyId: string, projectId: string, drawingId: string, userId: string, notify: boolean): Promise<{ notifying: boolean }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    await this.db.withTenant(companyId, async (sql) => {
      const [drawing] = await sql`SELECT id FROM site_drawings WHERE id = ${drawingId} AND project_id = ${projectId}`;
      if (!drawing) throw new NotFoundException(`Drawing ${drawingId} not found.`);

      if (notify) {
        await sql`DELETE FROM site_drawing_notification_mutes WHERE drawing_id = ${drawingId} AND user_id = ${userId}`;
      } else {
        await sql`
          INSERT INTO site_drawing_notification_mutes (company_id, project_id, drawing_id, user_id)
          VALUES (${companyId}, ${projectId}, ${drawingId}, ${userId})
          ON CONFLICT (drawing_id, user_id) DO NOTHING
        `;
      }
    });
    return { notifying: notify };
  }
}

// ── Row shapes + mappers ───────────────────────────────────────────────────

interface SiteDrawingRow {
  id: string; companyId: string; projectId: string; drawingNumber: string; drawingTitle: string;
  discipline: string | null; buildingOrZone: string | null; floorOrLevel: string | null;
  originator: string | null; responsibleSubcontractor: string | null;
  sourceProvider: SiteDrawing['sourceProvider']; sourceFileId: string; sourceWebUrl: string | null;
  currentRevisionId: string | null; currentWorkflowStatus: SiteDrawingWorkflowStatus; currentIsSuperseded: boolean;
  createdBy: string | null; createdAt: string; updatedAt: string;
  createdByName?: string | null; // on register rows and on getDrawing (detail view, shared links)
  // Migration 131. Optional so rows from hand-built fixtures (and a database before 131) map as Site Drawings.
  documentCategory?: DocumentCategory; contractorId?: string | null; submissionType?: ContractorPartyType | null;
  contractorName?: string | null; // only on rows loaded for the register list
}

// The date a revision was uploaded to (registered in) M4OS: its own row's creation time. Used on every stamp.
export function revisionUploadDate(revision: { createdAt?: string | Date | null }): Date {
  const d = revision.createdAt ? new Date(revision.createdAt) : new Date(NaN);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

interface SiteDrawingRevisionRow {
  id: string; companyId: string; projectId: string; drawingId: string; revisionNumber: string;
  workflowStatus: SiteDrawingWorkflowStatus; sourceStatusRaw: string | null; issueDate: string | null;
  sourceModifiedAt: string | null; lastVerifiedAt: string | null; contentHash: string | null;
  storageKey: string | null; sourceRevisionId: string | null; sourceWebUrl: string | null; fileSizeBytes: string | number | null;
  supersedesRevisionId: string | null; isSuperseded: boolean; offlineEligibility: boolean;
  synchronizationStatus: SiteDrawingRevision['synchronizationStatus']; uploadedBy: string | null;
  documentClassification: SiteDrawingRevision['documentClassification']; suitabilityCode: string | null;
  extractionStatus: SiteDrawingRevision['extractionStatus']; extractedFieldsRaw: SiteDrawingRevision['extractedFieldsRaw'] | null;
  importBatchId: string | null; reviewNotes: string | null;
  sourceProvider: SiteDrawingRevision['sourceProvider'] | null; sourceFileId: string | null;
  m4ReleaseStatus?: M4ReleaseStatus | null;
  createdAt: string; updatedAt: string;
}

interface SiteDrawingRevisionJoinRow {
  revisionId: string | null; revisionNumber: string; revisionWorkflowStatus: SiteDrawingWorkflowStatus;
  sourceStatusRaw: string | null; issueDate: string | null; sourceModifiedAt: string | null; lastVerifiedAt: string | null;
  contentHash: string | null; storageKey: string | null; sourceRevisionId: string | null; revisionSourceWebUrl: string | null;
  fileSizeBytes: string | number | null; supersedesRevisionId: string | null; isSuperseded: boolean;
  offlineEligibility: boolean; synchronizationStatus: SiteDrawingRevision['synchronizationStatus'];
  uploadedBy: string | null; documentClassification: SiteDrawingRevision['documentClassification']; suitabilityCode: string | null;
  extractionStatus: SiteDrawingRevision['extractionStatus']; extractedFieldsRaw: SiteDrawingRevision['extractedFieldsRaw'] | null;
  importBatchId: string | null; reviewNotes: string | null; m4ReleaseStatus?: M4ReleaseStatus | null;
  revisionCreatedAt: string; revisionUpdatedAt: string; revisionSourceProvider?: SiteDrawingRevision['sourceProvider'] | null; fullCount: string | number;
}

interface SiteDrawingOfflinePackageRow {
  id: string; companyId: string; userId: string; projectId: string; drawingId: string; revisionId: string;
  status: SiteDrawingOfflinePackageStatus; contentHash: string | null; fileSizeBytes: string | number | null;
  downloadedAt: string | null; lastVerifiedAt: string; createdAt: string; updatedAt: string;
}

interface SiteDrawingOrgMappingRow {
  id: string; companyId: string; projectId: string; pattern: string; organizationName: string;
  role: SiteDrawingOrgMappingRole; createdBy: string; createdAt: string;
}

const BULK_DOWNLOAD_MAX_DRAWINGS = 25;
const BULK_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
// One merged package PDF is built in memory, so it has its own, firmer limits.
const MERGED_PDF_MAX_DRAWINGS = 150;
const MERGED_PDF_MAX_BYTES = 150 * 1024 * 1024;

function toOrgMapping(row: SiteDrawingOrgMappingRow): SiteDrawingOrgMapping {
  return {
    id: row.id, companyId: row.companyId, projectId: row.projectId, pattern: row.pattern,
    organizationName: row.organizationName, role: row.role, createdBy: row.createdBy, createdAt: row.createdAt,
  };
}

function toResolution(r: ResolutionResult): SiteDrawingResolution {
  return { outcome: r.outcome, message: r.reason, affectedRevisionId: r.revisionId ?? undefined, storedRevisionNumber: r.storedRevisionNumber ?? undefined };
}

function toSiteDrawing(row: SiteDrawingRow): SiteDrawing {
  return {
    id: row.id, companyId: row.companyId, projectId: row.projectId, drawingNumber: row.drawingNumber,
    drawingTitle: row.drawingTitle, discipline: row.discipline ?? parseDisciplineFromDrawingNumber(row.drawingNumber), buildingOrZone: row.buildingOrZone ?? undefined,
    floorOrLevel: row.floorOrLevel ?? undefined, originator: row.originator ?? row.createdByName ?? undefined,
    responsibleSubcontractor: row.responsibleSubcontractor ?? undefined,
    sourceProvider: row.sourceProvider, sourceFileId: row.sourceFileId,
    sourceWebUrl: row.sourceWebUrl ?? undefined, currentRevisionId: row.currentRevisionId ?? undefined,
    currentWorkflowStatus: row.currentWorkflowStatus, currentIsSuperseded: row.currentIsSuperseded,
    createdBy: row.createdBy ?? undefined, createdAt: row.createdAt, updatedAt: row.updatedAt,
    documentCategory: row.documentCategory ?? 'SITE_DRAWING',
    disciplineTab: disciplineTabFor(row.discipline, row.drawingNumber),
    contractorId: row.contractorId ?? undefined, contractorName: row.contractorName ?? undefined,
    submissionType: row.submissionType ?? undefined,
  };
}

function toSiteDrawingRevision(r: SiteDrawingRevisionRow): SiteDrawingRevision {
  return {
    id: r.id, companyId: r.companyId, projectId: r.projectId, drawingId: r.drawingId, revisionNumber: r.revisionNumber,
    workflowStatus: r.workflowStatus, sourceStatusRaw: r.sourceStatusRaw ?? undefined, issueDate: r.issueDate ?? undefined,
    sourceModifiedAt: r.sourceModifiedAt ?? undefined, lastVerifiedAt: r.lastVerifiedAt ?? undefined, contentHash: r.contentHash ?? undefined,
    // A superseded revision's storage key is never sent to a client: the file is reachable only through the authorized, watermarked view route.
    storageKey: r.isSuperseded ? undefined : (r.storageKey ?? undefined), sourceRevisionId: r.sourceRevisionId ?? undefined, sourceWebUrl: r.sourceWebUrl ?? undefined,
    fileSizeBytes: r.fileSizeBytes != null ? Number(r.fileSizeBytes) : undefined, supersedesRevisionId: r.supersedesRevisionId ?? undefined,
    isSuperseded: r.isSuperseded, offlineEligibility: r.offlineEligibility, synchronizationStatus: r.synchronizationStatus,
    uploadedBy: r.uploadedBy ?? undefined, documentClassification: r.documentClassification, suitabilityCode: r.suitabilityCode ?? undefined,
    extractionStatus: r.extractionStatus, extractedFieldsRaw: r.extractedFieldsRaw ?? undefined, importBatchId: r.importBatchId ?? undefined,
    reviewNotes: r.reviewNotes ?? undefined, sourceProvider: r.sourceProvider ?? undefined, sourceFileId: r.sourceFileId ?? undefined,
    m4ReleaseStatus: isM4ReleaseStatus(r.m4ReleaseStatus) ? r.m4ReleaseStatus : null,
    createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

// Reads the current_revision_id-joined column names (revisionX) instead of
// the plain revision-table column names, for listDrawings()'s single-query
// register fetch.
function toSiteDrawingRevisionFromJoin(r: SiteDrawingRow & SiteDrawingRevisionJoinRow): SiteDrawingRevision {
  return {
    id: r.revisionId!, companyId: r.companyId, projectId: r.projectId, drawingId: r.id,
    revisionNumber: r.revisionNumber, workflowStatus: r.revisionWorkflowStatus, sourceStatusRaw: r.sourceStatusRaw ?? undefined,
    issueDate: r.issueDate ?? undefined, sourceModifiedAt: r.sourceModifiedAt ?? undefined, lastVerifiedAt: r.lastVerifiedAt ?? undefined,
    contentHash: r.contentHash ?? undefined, storageKey: r.isSuperseded ? undefined : (r.storageKey ?? undefined), sourceRevisionId: r.sourceRevisionId ?? undefined, sourceWebUrl: r.revisionSourceWebUrl ?? undefined,
    fileSizeBytes: r.fileSizeBytes != null ? Number(r.fileSizeBytes) : undefined, supersedesRevisionId: r.supersedesRevisionId ?? undefined,
    isSuperseded: r.isSuperseded, offlineEligibility: r.offlineEligibility, synchronizationStatus: r.synchronizationStatus,
    uploadedBy: r.uploadedBy ?? undefined, documentClassification: r.documentClassification, suitabilityCode: r.suitabilityCode ?? undefined,
    extractionStatus: r.extractionStatus, extractedFieldsRaw: r.extractedFieldsRaw ?? undefined, importBatchId: r.importBatchId ?? undefined,
    reviewNotes: r.reviewNotes ?? undefined, sourceProvider: r.revisionSourceProvider ?? undefined, createdAt: r.revisionCreatedAt, updatedAt: r.revisionUpdatedAt,
    m4ReleaseStatus: isM4ReleaseStatus(r.m4ReleaseStatus) ? r.m4ReleaseStatus : null,
  };
}

function toOfflinePackage(row: SiteDrawingOfflinePackageRow): SiteDrawingOfflinePackage {
  return {
    id: row.id, companyId: row.companyId, userId: row.userId, projectId: row.projectId, drawingId: row.drawingId,
    revisionId: row.revisionId, status: row.status, contentHash: row.contentHash ?? undefined,
    fileSizeBytes: row.fileSizeBytes != null ? Number(row.fileSizeBytes) : undefined, downloadedAt: row.downloadedAt ?? undefined,
    lastVerifiedAt: row.lastVerifiedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
