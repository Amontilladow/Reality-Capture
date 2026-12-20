import type { SiteDrawingBulkExclusionCode, SiteDrawingWorkflowStatus } from '@engineeringos/types';

// Pure eligibility rules for a bulk status change (no database), so every rule is tested exhaustively.
// A drawing is evaluated on its CURRENT revision only; the status of older revisions is never touched.
export interface BulkCandidate {
  drawingId: string;
  drawingNumber: string;
  drawingTitle: string;
  currentRevisionId: string | null;
  revisionNumber: string | null;
  revisionSuperseded: boolean;
  extractionStatus: 'CONFIRMED' | 'NEEDS_REVIEW' | 'CONFLICT' | 'MANUAL' | null;
  currentStatus: SiteDrawingWorkflowStatus;
  openConflicts: number;
}

export type BulkVerdict =
  | { kind: 'eligible' }
  | { kind: 'unchanged' }
  | { kind: 'excluded'; code: SiteDrawingBulkExclusionCode; reason: string };

// Order matters: the first rule that applies is the reason reported.
export function evaluateBulkCandidate(c: BulkCandidate | undefined, target: SiteDrawingWorkflowStatus): BulkVerdict {
  const excluded = (code: SiteDrawingBulkExclusionCode, reason: string): BulkVerdict => ({ kind: 'excluded', code, reason });
  if (!c) return excluded('NOT_FOUND', 'Drawing not found in this project.');
  if (!c.currentRevisionId) return excluded('NO_CURRENT_REVISION', 'The drawing has no current revision.');
  if (c.revisionSuperseded) return excluded('SUPERSEDED_REVISION', 'Its current revision has been superseded by a later one.');
  if (c.currentStatus === 'SUPERSEDED' || c.currentStatus === 'WITHDRAWN') {
    return excluded('WITHDRAWN_OR_SUPERSEDED_DRAWING', `The drawing is ${c.currentStatus === 'SUPERSEDED' ? 'superseded' : 'withdrawn'}; change it individually.`);
  }
  if (c.extractionStatus === 'CONFLICT') return excluded('EXTRACTION_CONFLICT', 'Extraction flagged a conflict on this revision. Resolve it first.');
  if (c.openConflicts > 0) return excluded('OPEN_REVISION_CONFLICT', 'A revision conflict is open on this drawing. Resolve it first.');
  if (c.extractionStatus === 'NEEDS_REVIEW') return excluded('EXTRACTION_NEEDS_REVIEW', 'The extracted details are awaiting review. Verify them first.');
  if (c.currentStatus === target) return { kind: 'unchanged' };
  return { kind: 'eligible' };
}
