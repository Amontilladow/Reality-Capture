import { apiGet, apiGetWithMeta, apiPatch, apiPost, apiDelete, apiDownload, apiDownloadPost } from './client';
import type {
  SiteDrawingWithCurrentRevision, SiteDrawingRevision, SiteDrawingWorkflowStatus,
  SiteDrawingOfflinePackage, SiteDrawingOfflinePackageStatus, SiteDrawingSourceHealth,
  SiteDrawingImportBatch, SiteDrawingReviewQueueItem, DocSource, ExtractedDrawingFields,
  SiteDrawingOrgMapping, SiteDrawingOrgMappingRole, DocumentCategory, DisciplineTab, ContractorPartyType, DocumentHubCounts, EdarRegisterFilter,
} from '@engineeringos/types';
export type {
  DocumentCategory, DisciplineTab, ContractorPartyType, DocumentHubCounts, ProjectContractor,
} from '@engineeringos/types';
export {
  DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS, disciplineTabFor,
} from '@engineeringos/types';
export type {
  SiteDrawing, SiteDrawingRevision, SiteDrawingWithCurrentRevision, SiteDrawingWorkflowStatus,
  SiteDrawingOfflinePackage, SiteDrawingOfflinePackageStatus, SiteDrawingSourceHealth, SiteDrawingSourceProvider,
  SiteDrawingDocumentClassification, SiteDrawingExtractionStatus, SiteDrawingImportBatch, SiteDrawingImportBatchStatus,
  SiteDrawingReviewQueueItem, ExtractedDrawingFields, DocSource, SiteDrawingOrgMapping, SiteDrawingOrgMappingRole,
} from '@engineeringos/types';
export {
  SITE_DRAWING_WORKFLOW_STATUSES, SITE_DRAWING_SELECTABLE_STATUSES, VALID_FOR_SITE_USE_STATUSES, SITE_DRAWING_DOCUMENT_CLASSIFICATIONS,
  SITE_DRAWING_EXTRACTION_STATUSES, SITE_DRAWING_ORG_MAPPING_ROLES,
} from '@engineeringos/types';
import { presignedUpload } from './storage-upload';
import { uploadContentType } from '../document-upload';

const base = (projectId: string) => `/projects/${projectId}/site-drawings`;

// Site Drawing Hub integrity hardening, Phase 5: these PUTs had no timeout
// at all before (axios's own default is 0 -- no limit), so a genuinely
// stalled connection left the uploader stuck on "Uploading…" indefinitely
// with no way to tell a hang apart from a slow-but-working large transfer.
// 15 minutes is generous enough for a 500 MB archive (an import batch's own
// upper limit) on a slow site connection; it is NOT meant to be tight
// enough to ever cut off a legitimate upload still making progress --
// a real stall, not a slow one, is what this guards against.
const UPLOAD_TIMEOUT_MS = 15 * 60 * 1000;

export type UploadProgressCallback = (fractionComplete: number) => void;


export interface SiteDrawingFilters {
  search?: string;
  discipline?: string;
  buildingOrZone?: string;
  floorOrLevel?: string;
  responsibleSubcontractor?: string;
  workflowStatus?: SiteDrawingWorkflowStatus;
  // Projects Documents Hub tabs. Omitted category = Site Drawings.
  documentCategory?: DocumentCategory;
  disciplineTab?: DisciplineTab;
  contractorId?: string;
  // Site Drawings only: Main Contractor (includes drawings with no party stored) or Subcontractor.
  party?: ContractorPartyType;
  // Site Drawings only: M4 engineering review filter (pending, rectification, verification, on_hold, released, overdue).
  edar?: EdarRegisterFilter;
  page?: number;
  perPage?: number;
}

export const getSiteDrawingUploadUrl = (projectId: string, filename: string, documentCategory?: DocumentCategory) =>
  apiPost<{ uploadUrl: string; storageKey: string }>(`${base(projectId)}/upload-url`, { filename, ...(documentCategory ? { documentCategory } : {}) });

export interface RegisterSiteDrawingInput {
  drawingNumber: string;
  drawingTitle: string;
  discipline?: string;
  buildingOrZone?: string;
  floorOrLevel?: string;
  originator?: string;
  responsibleSubcontractor?: string;
  revisionNumber: string;
  workflowStatus: SiteDrawingWorkflowStatus;
  issueDate?: string;
  storageKey: string;
  // Projects Documents Hub (omitted = Site Drawing). Every other category needs its contractor; Method Statements
  // also need the submission type.
  documentCategory?: DocumentCategory;
  contractorId?: string;
  submissionType?: ContractorPartyType;
}
export const registerSiteDrawing = (projectId: string, input: RegisterSiteDrawingInput) =>
  apiPost<SiteDrawingWithCurrentRevision>(base(projectId), input);

// A drawing number must be unique within a project's register -- used as
// the user types a number (Register/Edit modals) to warn and block
// BEFORE a submit attempt, not just after a failed one.
// Outside Site Drawings a number is checked within its category and contractor (the document's identity).
export const checkSiteDrawingNumberExists = (
  projectId: string, drawingNumber: string, excludeDrawingId?: string, scope?: { documentCategory?: DocumentCategory; contractorId?: string },
) =>
  apiGet<{ exists: boolean; existingDrawingId?: string; existingTitle?: string }>(`${base(projectId)}/check-drawing-number`, {
    params: { drawingNumber, excludeDrawingId, ...(scope?.documentCategory && scope.documentCategory !== 'SITE_DRAWING' ? scope : {}) },
  });

/** Whether the signed-in user may add drawings, documents and revisions to this project. */
export const getCanAddDocuments = (projectId: string) => apiGet<{ canAdd: boolean }>(`${base(projectId)}/can-add`);

// Projects Documents Hub tab badges: documents per category and discipline tab.
export const getDocumentHubCounts = (projectId: string) => apiGet<DocumentHubCounts>(`${base(projectId)}/hub-counts`);

// Just the upload half (presigned URL, then PUT straight to storage) --
// split out from uploadAndRegisterSiteDrawing below so the registration
// modal can upload a dropped file immediately, run extraction against the
// result, and only call registerSiteDrawing() once the uploader has
// reviewed/corrected the pre-filled fields.
export async function uploadSiteDrawingFile(projectId: string, file: File, onProgress?: UploadProgressCallback, documentCategory?: DocumentCategory): Promise<{ storageKey: string }> {
  return presignedUpload(file, {
    requestUrl: () => getSiteDrawingUploadUrl(projectId, file.name, documentCategory),
    register: async (storageKey) => ({ storageKey }),
  }, { contentType: uploadContentType(file.name), timeoutMs: UPLOAD_TIMEOUT_MS, onProgress });
}

// The same embedded-text/OCR pipeline the bulk import pipeline already
// uses, run against this one already-uploaded file. Returns null (not an
// error) when nothing could be confidently read -- the caller's form just
// stays blank for manual entry, same as before this existed.
export const extractSiteDrawingFields = (projectId: string, storageKey: string) =>
  apiPost<ExtractedDrawingFields | null>(`${base(projectId)}/extract-fields`, { storageKey });

// Re-runs extraction against a drawing's CURRENT revision file in place --
// no re-upload needed. For a drawing that fell back to its filename (an
// older, now-fixed extraction bug, or a genuinely unreadable file).
// Returns null (not an error) when nothing could be confidently read.
export const reExtractSiteDrawingFields = (projectId: string, drawingId: string) =>
  apiPost<ExtractedDrawingFields | null>(`${base(projectId)}/${drawingId}/re-extract`, {});

// The 3-step upload flow every other upload in this app uses (get a
// presigned URL, PUT the file straight to storage, then register the
// metadata); see drawings.api.ts's uploadDrawing() for the pattern this
// mirrors.
export async function uploadAndRegisterSiteDrawing(projectId: string, file: File, meta: Omit<RegisterSiteDrawingInput, 'storageKey'>): Promise<SiteDrawingWithCurrentRevision> {
  const { storageKey } = await uploadSiteDrawingFile(projectId, file);
  return registerSiteDrawing(projectId, { ...meta, storageKey });
}

export async function uploadAndAddSiteDrawingRevision(projectId: string, drawingId: string, file: File, meta: Omit<AddRevisionInput, 'storageKey'>, documentCategory?: DocumentCategory): Promise<SiteDrawingWithCurrentRevision> {
  return presignedUpload(file, {
    requestUrl: () => getSiteDrawingUploadUrl(projectId, file.name, documentCategory),
    register: (storageKey) => addSiteDrawingRevision(projectId, drawingId, { ...meta, storageKey }),
  }, { contentType: uploadContentType(file.name), timeoutMs: UPLOAD_TIMEOUT_MS });
}

export const listSiteDrawings = (projectId: string, filters: SiteDrawingFilters) =>
  apiGetWithMeta<SiteDrawingWithCurrentRevision[]>(base(projectId), { params: filters });

// Same filters as listSiteDrawings, no pagination -- the server exports
// every matching drawing, not just whatever page is currently loaded.
export const exportSiteDrawingRegister = (
  projectId: string, filters: Omit<SiteDrawingFilters, 'page' | 'perPage'>, filename: string,
) => apiDownload(`${base(projectId)}/export?${new URLSearchParams(
  Object.entries(filters).filter(([, v]) => v !== undefined && v !== '') as [string, string][],
).toString()}`, filename);

export interface SiteDrawingFilterOptions {
  disciplines: string[];
  buildingsOrZones: string[];
  floorsOrLevels: string[];
  subcontractors: string[];
}
export const getSiteDrawingFilterOptions = (projectId: string, documentCategory?: DocumentCategory) =>
  apiGet<SiteDrawingFilterOptions>(`${base(projectId)}/filter-options`, documentCategory && documentCategory !== 'SITE_DRAWING' ? { params: { documentCategory } } : undefined);

export interface SiteDrawingDashboardStats {
  total: number;
  currentAuthorized: number;
  superseded: number;
  underReview: number;
  newlyReceived: number;
  requiringAttention: number;
  recentRevisionActivity: number;
  // Revisions waiting in the Review Queue (included in requiringAttention).
  pendingReview?: number;
}
export const getSiteDrawingDashboardStats = (projectId: string, documentCategory?: DocumentCategory) =>
  apiGet<SiteDrawingDashboardStats>(`${base(projectId)}/dashboard-stats`, documentCategory && documentCategory !== 'SITE_DRAWING' ? { params: { documentCategory } } : undefined);

// ── Organization mapping (master spec section 4) ────────────────────────
export const listSiteDrawingOrgMappings = (projectId: string) =>
  apiGet<SiteDrawingOrgMapping[]>(`${base(projectId)}/org-mappings`);

export const createSiteDrawingOrgMapping = (projectId: string, pattern: string, organizationName: string, role: SiteDrawingOrgMappingRole) =>
  apiPost<SiteDrawingOrgMapping>(`${base(projectId)}/org-mappings`, { pattern, organizationName, role });

export const deleteSiteDrawingOrgMapping = (projectId: string, mappingId: string) =>
  apiDelete<{ removed: boolean }>(`${base(projectId)}/org-mappings/${mappingId}`);

export const getSiteDrawingSourceHealth = (projectId: string) =>
  apiGet<SiteDrawingSourceHealth>(`${base(projectId)}/source-health`);

export interface SiteDrawingSyncOutcome {
  status: 'SUCCESS' | 'FAILED';
  drawingsSeen: number;
  drawingsCreated: number;
  revisionsCreated: number;
  // A cross-source match (same drawing_number, already registered from a
  // different provider) left un-promoted pending a human decision in the
  // Review Queue, instead of silently registered as a second drawing.
  conflictsCreated: number;
}
// Triggers an immediate sync rather than waiting for the sync job's own
// 15-minute schedule (SiteDrawingSyncService): 'sharepoint' is the
// default since it's the only provider with a real adapter today.
export const triggerSiteDrawingSync = (projectId: string, provider: 'sharepoint' | 'aconex' | 'procore' = 'sharepoint') =>
  apiPost<SiteDrawingSyncOutcome>(`${base(projectId)}/sync`, { provider });

export const getSiteDrawing = (projectId: string, drawingId: string) =>
  apiGet<SiteDrawingWithCurrentRevision>(`${base(projectId)}/${drawingId}`);

export interface UpdateSiteDrawingInput {
  drawingNumber?: string;
  drawingTitle?: string;
  revisionNumber?: string;
  discipline?: string;
  originator?: string;
  buildingOrZone?: string;
  floorOrLevel?: string;
  responsibleSubcontractor?: string;
  // Site Drawings only.
  submissionType?: ContractorPartyType;
}
// Projects Documents Hub: files a document (outside Site Drawings) under another contractor on the same project.
// The id, revisions, history, share links and QR codes stay as they are; refused if the new contractor already
// has the same document number in this category.
export const changeDocumentContractor = (projectId: string, drawingId: string, input: { contractorId: string; submissionType?: ContractorPartyType }) =>
  apiPatch<SiteDrawingWithCurrentRevision>(`${base(projectId)}/${drawingId}/contractor`, input);

// Corrects a drawing already sitting plainly in the register -- the gap
// resolveReview() doesn't cover (that flow only ever sees a revision
// while it's still pending in the Review Queue).
export const updateSiteDrawing = (projectId: string, drawingId: string, input: UpdateSiteDrawingInput) =>
  apiPatch<SiteDrawingWithCurrentRevision>(`${base(projectId)}/${drawingId}`, input);

// The current revision of each selected drawing, as one ZIP of stamped PDFs (same people as the single Download PDF).
export const bulkDownloadSiteDrawings = (projectId: string, drawingIds: string[]) =>
  apiDownloadPost(`${base(projectId)}/bulk-download`, { ids: drawingIds }, `drawings_${new Date().toISOString().slice(0, 10)}.zip`);

export const deleteSiteDrawing = (projectId: string, drawingId: string) =>
  apiDelete<{ message: string }>(`${base(projectId)}/${drawingId}`);

export const bulkDeleteSiteDrawings = (projectId: string, drawingIds: string[]) =>
  apiPost<{ deleted: number; failed: number; failures: { id: string; reason: string }[] }>(`${base(projectId)}/bulk-delete`, { ids: drawingIds });

export const listSiteDrawingRevisions = (projectId: string, drawingId: string) =>
  apiGet<SiteDrawingRevision[]>(`${base(projectId)}/${drawingId}/revisions`);

export interface AddRevisionInput {
  revisionNumber: string;
  workflowStatus: SiteDrawingWorkflowStatus;
  issueDate?: string;
  storageKey: string;
  offlineEligibility?: boolean;
}
export const addSiteDrawingRevision = (projectId: string, drawingId: string, input: AddRevisionInput) =>
  apiPost<SiteDrawingWithCurrentRevision>(`${base(projectId)}/${drawingId}/revisions`, input);

export const setSiteDrawingWorkflowStatus = (projectId: string, drawingId: string, revisionId: string, workflowStatus: SiteDrawingWorkflowStatus, reason?: string) =>
  apiPatch<SiteDrawingRevision>(`${base(projectId)}/${drawingId}/revisions/${revisionId}/workflow-status`, { workflowStatus, reason });

// Per-drawing "Notify me" toggle (watchers): whether the current user gets
// notified of this drawing's revisions/status changes. Defaults to true
// (the unchanged project-wide behavior) unless explicitly muted.
export const getSiteDrawingNotifyMe = (projectId: string, drawingId: string) =>
  apiGet<{ notifying: boolean }>(`${base(projectId)}/${drawingId}/notify-me`);
export const setSiteDrawingNotifyMe = (projectId: string, drawingId: string, notify: boolean) =>
  apiPatch<{ notifying: boolean }>(`${base(projectId)}/${drawingId}/notify-me`, { notify });

// Batch counterpart: sets the same status on every selected drawing's
// current revision at once (e.g. clearing "Status unknown" across a whole
// just-imported batch), alongside -- not instead of -- the per-drawing
// picker above.
export const bulkSetSiteDrawingWorkflowStatus = (projectId: string, drawingIds: string[], workflowStatus: SiteDrawingWorkflowStatus, reason?: string) =>
  apiPost<{ updated: number; failed: number; failures: { id: string; reason: string }[] }>(`${base(projectId)}/bulk-workflow-status`, { ids: drawingIds, workflowStatus, reason });

// A fresh short-lived (15 min) presigned URL; never cached/reused past
// that window (brief section 9). Callers should fetch this right before
// opening the viewer or starting an offline download, not store it.
//
// purpose: 'view' (default) backs the in-browser PDF viewer and always
// works, including on a superseded revision -- viewing it with its
// watermark is required, not blocked. 'download' backs an explicit
// save-the-file action and is rejected server-side once the revision is
// superseded (master spec section 8: enforced on the backend, not by
// hiding the button).
export const getSiteDrawingDownloadUrl = (projectId: string, revisionId: string, purpose: 'view' | 'download' = 'view') =>
  apiGet<{ url: string; expiresInSeconds: number; workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; watermarked: boolean; edarStamp?: 'released' | 'pending' }>(`${base(projectId)}/revisions/${revisionId}/download`, { params: { purpose } });

export const listOfflinePackages = (projectId: string) =>
  apiGet<SiteDrawingOfflinePackage[]>(`${base(projectId)}/offline-packages`);

export const startOfflinePackage = (projectId: string, revisionId: string) =>
  apiPost<SiteDrawingOfflinePackage>(`${base(projectId)}/offline-packages`, { revisionId });

export const completeOfflinePackage = (projectId: string, packageId: string, status: SiteDrawingOfflinePackageStatus, contentHash?: string, fileSizeBytes?: number) =>
  apiPatch<SiteDrawingOfflinePackage>(`${base(projectId)}/offline-packages/${packageId}/complete`, { status, contentHash, fileSizeBytes });

export const revalidateOfflinePackage = (projectId: string, packageId: string) =>
  apiPost<{ package: SiteDrawingOfflinePackage; revision: SiteDrawingRevision; isStale: boolean }>(`${base(projectId)}/offline-packages/${packageId}/revalidate`);

export const removeOfflinePackage = (projectId: string, packageId: string) =>
  apiPatch<{ removed: boolean }>(`${base(projectId)}/offline-packages/${packageId}/remove`, {});

// ── Bulk import (ZIP/PDF packages) + review queue ──────────────────────────
// The backend side of this (SiteDrawingImportController/Service) already
// existed with no frontend client at all -- these functions, the upload
// flow below, and the Hub's Import/Review Queue UI are what actually make
// it reachable.

const importBase = (projectId: string) => `${base(projectId)}/import-batches`;

export const getImportBatchUploadUrl = (projectId: string, filename: string) =>
  apiPost<{ uploadUrl: string; storageKey: string }>(`${importBase(projectId)}/upload-url`, { filename });

export interface CreateImportBatchInput {
  storageKey: string;
  originalFilename: string;
  sourceSystem: DocSource;
  // Projects Documents Hub: the category the package fills (Site Drawings when absent), and outside Site Drawings
  // the contractor, submission type (Method Statements) and discipline tab label for every document in it.
  documentCategory?: DocumentCategory;
  contractorId?: string;
  submissionType?: ContractorPartyType;
  discipline?: string;
}
export type ImportBatchScope = Pick<CreateImportBatchInput, 'documentCategory' | 'contractorId' | 'submissionType' | 'discipline'>;
export const createImportBatch = (projectId: string, input: CreateImportBatchInput) =>
  apiPost<SiteDrawingImportBatch>(importBase(projectId), input);

// Same 3-step upload flow as uploadAndRegisterSiteDrawing -- the content
// type has to match exactly what getUploadUrl() signed server-side
// (SiteDrawingImportService.getUploadUrl: .zip -> application/zip,
// .rar -> application/x-rar-compressed, else application/pdf), or the
// presigned PUT's signature won't match.
export async function uploadImportBatch(projectId: string, file: File, sourceSystem: DocSource, onProgress?: UploadProgressCallback, scope: ImportBatchScope = {}): Promise<SiteDrawingImportBatch> {
  const lowerName = file.name.toLowerCase();
  const contentType = lowerName.endsWith('.zip') ? 'application/zip' : lowerName.endsWith('.rar') ? 'application/x-rar-compressed' : 'application/pdf';
  return presignedUpload(file, {
    requestUrl: () => getImportBatchUploadUrl(projectId, file.name),
    register: (storageKey) => createImportBatch(projectId, { storageKey, originalFilename: file.name, sourceSystem, ...scope }),
  }, { contentType, timeoutMs: UPLOAD_TIMEOUT_MS, onProgress });
}

export const listImportBatches = (projectId: string) =>
  apiGet<SiteDrawingImportBatch[]>(importBase(projectId));

export const getImportBatch = (projectId: string, batchId: string) =>
  apiGet<SiteDrawingImportBatch>(`${importBase(projectId)}/${batchId}`);

// Clears one row from the Batches log; never deletes the drawings/
// revisions that batch actually created.
export const deleteImportBatch = (projectId: string, batchId: string) =>
  apiDelete<{ message: string }>(`${base(projectId)}/import-activity/${batchId}`);

// Clears the whole import activity log in one request (never the drawings the imports created).
export const clearImportActivity = (projectId: string) =>
  apiDelete<{ message: string; cleared: number }>(`${base(projectId)}/import-activity`);

export const listReviewQueue = (projectId: string) =>
  apiGet<SiteDrawingReviewQueueItem[]>(`${importBase(projectId)}/review-queue`);

export interface ResolveReviewInput {
  drawingNumber?: string;
  drawingTitle?: string;
  revisionNumber?: string;
  reviewNotes: string;
}
export const resolveReview = (projectId: string, revisionId: string, input: ResolveReviewInput) =>
  apiPatch<SiteDrawingRevision>(`${importBase(projectId)}/review-queue/${revisionId}`, { ...input, extractionStatus: 'CONFIRMED' });

// The two decisions on a PENDING review item (SiteDrawingReviewQueueItem.
// isPendingPromotion) -- reconcile() left it un-promoted because identity
// or revision chronology couldn't be confirmed automatically, and only a
// human can settle which of these is true.
export const confirmRevisionAsNew = (projectId: string, revisionId: string, reviewNotes: string) =>
  apiPatch<SiteDrawingRevision>(`${importBase(projectId)}/review-queue/${revisionId}/confirm-as-revision`, { reviewNotes });

export interface SplitAsNewDrawingInput {
  drawingNumber: string;
  drawingTitle: string;
  revisionNumber?: string;
  reviewNotes: string;
}
export const splitRevisionAsNewDrawing = (projectId: string, revisionId: string, input: SplitAsNewDrawingInput) =>
  apiPatch<SiteDrawingRevision>(`${importBase(projectId)}/review-queue/${revisionId}/split-as-new-drawing`, input);

// ── Revision conflicts: same drawing number + same revision label, different file content ──
export interface RevisionConflict {
  id: string; projectId: string; drawingId: string; drawingNumber: string; drawingTitle: string; revisionNumber: string;
  status: 'OPEN' | 'KEPT_EXISTING' | 'ACCEPTED_AS_REVISION'; reason: string; createdAt: string;
  existing: { revisionId: string; sourceProvider: string | null; contentHash: string | null; fileSizeBytes: number | null; uploadedAt: string };
  incoming: { sourceProvider: string | null; sourceFileId: string | null; contentHash: string | null; fileSizeBytes: number | null; uploadedBy: string | null; importBatchId: string | null; hasStoredFile: boolean };
  resolvedBy: string | null; resolvedAt: string | null; resolutionNote: string | null; resolvedRevisionId: string | null;
}

export const listRevisionConflicts = (projectId: string, status?: RevisionConflict['status']) =>
  apiGet<RevisionConflict[]>(`${base(projectId)}/revision-conflicts`, { params: status ? { status } : undefined });

export const resolveRevisionConflict = (projectId: string, conflictId: string, input: { action: 'KEEP_EXISTING' | 'ACCEPT_AS_REVISION'; note: string; revisionNumber?: string }) =>
  apiPatch<RevisionConflict>(`${base(projectId)}/revision-conflicts/${conflictId}`, input);
