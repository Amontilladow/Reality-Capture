import type { SiteDrawing, SiteDrawingRevision, SiteDrawingWorkflowStatus, DocumentCategory, ContractorPartyType, M4ReleaseStatus } from '@engineeringos/types';
import { isM4ReleaseStatus } from '@engineeringos/types';

// Row shapes of site_drawings / site_drawing_revisions as postgres.js returns them (camelCased), and the revision
// mapper, shared by SiteDrawingsService (register), SiteDrawingDownloadsService (file delivery) and
// SiteDrawingOfflinePackagesService (offline packages).

export interface SiteDrawingRow {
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

export interface SiteDrawingRevisionRow {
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

export function toSiteDrawingRevision(r: SiteDrawingRevisionRow): SiteDrawingRevision {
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
