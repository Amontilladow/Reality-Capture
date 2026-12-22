import type {
  SiteDrawingSourceProvider, SiteDrawingWorkflowStatus, SiteDrawingDocumentClassification, SiteDrawingExtractionStatus,
  SiteDrawingImportBatchStatus,
} from '../../lib/api/site-drawings.api';
import { VALID_FOR_SITE_USE_STATUSES } from '../../lib/api/site-drawings.api';
import type { StatusTone } from '../../lib/status-tone';

export const WORKFLOW_STATUS_LABELS: Record<SiteDrawingWorkflowStatus, string> = {
  APPROVED: 'Code A – Approved',
  APPROVED_WITH_COMMENTS: 'Code B – Approved with comments',
  REVISE_RESUBMIT: 'Code C – Revise & resubmit',
  UNDER_REVIEW: 'Code UR – Under review',
  REJECTED: 'Code D – Rejected',
  SUPERSEDED: 'Superseded',
  // Legacy values: kept so existing records still load, shown as the code they
  // map to (so only the five codes and Superseded ever appear); not selectable.
  APPROVED_FOR_CONSTRUCTION: 'Code A – Approved',
  WITHDRAWN: 'Code D – Rejected',
  UNKNOWN: 'Code UR – Under review',
};

// One shared tone vocabulary (status-tone.ts), same as every other module
// in this app; a drawing's workflow status is a status badge like any
// other, not a bespoke color scheme.
export const WORKFLOW_STATUS_TONE: Record<SiteDrawingWorkflowStatus, StatusTone> = {
  UNDER_REVIEW: 'progress',
  APPROVED: 'success',
  APPROVED_WITH_COMMENTS: 'success',
  REVISE_RESUBMIT: 'warning',
  APPROVED_FOR_CONSTRUCTION: 'success',
  REJECTED: 'danger',
  SUPERSEDED: 'neutral',
  WITHDRAWN: 'danger',
  UNKNOWN: 'progress',
};

export function isValidForSiteUse(status: SiteDrawingWorkflowStatus): boolean {
  return (VALID_FOR_SITE_USE_STATUSES as readonly SiteDrawingWorkflowStatus[]).includes(status);
}

// documentClassification defaults to 'CONSTRUCTION'; same backward-
// compatible default the API's own isConfirmedCurrent() uses, so a caller
// that hasn't been updated to pass it yet keeps its exact prior behavior.
export function isConfirmedCurrent(status: SiteDrawingWorkflowStatus, isSuperseded: boolean, documentClassification: SiteDrawingDocumentClassification = 'CONSTRUCTION'): boolean {
  return isValidForSiteUse(status) && !isSuperseded && documentClassification === 'CONSTRUCTION';
}

export const DOCUMENT_CLASSIFICATION_LABELS: Record<SiteDrawingDocumentClassification, string> = {
  CONSTRUCTION: 'Construction',
  FINAL: 'Final',
  AS_BUILT: 'As-Built',
};

export const EXTRACTION_STATUS_LABELS: Record<SiteDrawingExtractionStatus, string> = {
  CONFIRMED: 'Confirmed',
  NEEDS_REVIEW: 'Needs review',
  CONFLICT: 'Conflict',
  MANUAL: 'Manual entry',
};

export const EXTRACTION_STATUS_TONE: Record<SiteDrawingExtractionStatus, StatusTone> = {
  CONFIRMED: 'success',
  NEEDS_REVIEW: 'warning',
  CONFLICT: 'danger',
  MANUAL: 'neutral',
};

export const IMPORT_BATCH_STATUS_LABELS: Record<SiteDrawingImportBatchStatus, string> = {
  PENDING: 'Pending',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  PARTIAL: 'Completed with errors',
  FAILED: 'Failed',
};

export const IMPORT_BATCH_STATUS_TONE: Record<SiteDrawingImportBatchStatus, StatusTone> = {
  PENDING: 'neutral',
  PROCESSING: 'progress',
  COMPLETED: 'success',
  PARTIAL: 'warning',
  FAILED: 'danger',
};

export function isImportBatchInProgress(status: SiteDrawingImportBatchStatus): boolean {
  return status === 'PENDING' || status === 'PROCESSING';
}

export function needsApprovalWarning(status: SiteDrawingWorkflowStatus): boolean {
  return status === 'UNKNOWN' || status === 'UNDER_REVIEW' || status === 'REVISE_RESUBMIT';
}

export type { SiteDrawingOverlay } from '@engineeringos/types';
export { siteDrawingOverlay, supersededWatermarkLine } from '@engineeringos/types';

export const SOURCE_PROVIDER_LABELS: Record<SiteDrawingSourceProvider, string> = {
  internal: 'Local',
  manual_link: 'Manual link',
  sharepoint: 'SharePoint',
  aconex: 'Aconex',
  procore: 'Procore',
  bim360: 'BIM 360',
};

export function sourceProviderLabel(provider: SiteDrawingSourceProvider): string {
  return SOURCE_PROVIDER_LABELS[provider] ?? provider;
}

export function formatVerifiedAt(iso?: string): string {
  if (!iso) return 'Never verified';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'Verified just now';
  if (mins < 60) return `Verified ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Verified ${hrs}h ago`;
  return `Verified ${Math.floor(hrs / 24)}d ago`;
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatFileSize(bytes?: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// One drawing as a register row (components/ui/Register.tsx): the short
// status code, its full label and tone, the revision and a short date.
export function drawingRegisterFields(d: {
  currentWorkflowStatus: SiteDrawingWorkflowStatus;
  createdAt?: string;
  currentRevision?: { revisionNumber?: string | null; issueDate?: string | null; lastVerifiedAt?: string | null } | null;
}) {
  const label = WORKFLOW_STATUS_LABELS[d.currentWorkflowStatus];
  const m = /^Code\s+(\w+)/.exec(label);
  const when = d.currentRevision?.issueDate ?? d.currentRevision?.lastVerifiedAt ?? d.createdAt;
  return {
    code: m ? m[1] : d.currentWorkflowStatus === 'SUPERSEDED' ? 'SS' : '?',
    codeLabel: label,
    tone: WORKFLOW_STATUS_TONE[d.currentWorkflowStatus],
    meta: {
      top: d.currentRevision?.revisionNumber ? `Rev ${d.currentRevision.revisionNumber}` : undefined,
      bottom: when ? new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' }) : undefined,
    },
  };
}
