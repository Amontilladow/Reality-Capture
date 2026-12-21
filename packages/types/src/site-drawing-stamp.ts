import type { SiteDrawingWorkflowStatus, SiteDrawingDocumentClassification } from './site-drawing.types';

// The status stamp printed on a drawing. ONE rule set, shared by the web viewer (paints it on screen) and the API
// (writes it into the PDF a user downloads), so the two can never disagree.
export interface SiteDrawingOverlay {
  label: string; // full status wording (accessibility / tests)
  lines: [string] | [string, string]; // what the stamp prints: big headline, optional smaller second line
  color: string; // a real hex value, not a Tailwind class -- drawn directly on a canvas 2D context, which can't read CSS classes
}

// Stamp colours, owner-approved: green and maroon follow the supplied
// sample stamps; the rest were chosen by the owner for the stamps that
// were created in the same format.
const STAMP_GREEN = '#06693a';
const STAMP_MAROON = '#780a45';
const STAMP_BLACK = '#111111';
const STAMP_TEAL = '#0f766e';
const STAMP_RED = '#dc2626';
const STAMP_YELLOW = '#eab308';

// A visual stamp placed on the PDF page, in its top-left
// corner. On screen it is painted over the rendered page (SiteDrawingPdfViewer
// draws it fresh on every render); on download the API writes it into a separate copy. The original bytes in storage are never
// touched). Checked in order of severity/certainty, most definitive first:
// currency (superseded) and withdrawal/rejection outrank everything else,
// document classification (FINAL/AS_BUILT) is informational but still
// overrides a plain approval label, and only what's left maps to the
// brief's own vocabulary.
export function siteDrawingOverlay(revision: {
  workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; documentClassification: SiteDrawingDocumentClassification;
}): SiteDrawingOverlay {
  const { workflowStatus, isSuperseded, documentClassification } = revision;

  if (isSuperseded) return { label: 'SUPERSEDED', lines: ['SUPERSEDED'], color: STAMP_MAROON };
  if (workflowStatus === 'REJECTED' || workflowStatus === 'WITHDRAWN') return { label: 'CODE D — REJECTED', lines: ['REJECTED'], color: STAMP_BLACK };
  if (workflowStatus === 'REVISE_RESUBMIT') return { label: 'CODE C — REVISE & RESUBMIT', lines: ['REVISE &', 'RESUBMIT'], color: STAMP_RED };
  if (documentClassification === 'AS_BUILT') return { label: 'AS-BUILT', lines: ['AS-BUILT'], color: STAMP_TEAL };
  if (documentClassification === 'FINAL') return { label: 'FINAL', lines: ['FINAL'], color: STAMP_TEAL };
  if (workflowStatus === 'APPROVED' || workflowStatus === 'APPROVED_WITH_COMMENTS' || workflowStatus === 'APPROVED_FOR_CONSTRUCTION') {
    return { label: 'APPROVED FOR CONSTRUCTION', lines: ['APPROVED', 'FOR CONSTRUCTION'], color: STAMP_GREEN };
  }
  return { label: 'CODE UR — UNDER REVIEW', lines: ['UNDER REVIEW'], color: STAMP_YELLOW }; // UNDER_REVIEW, and legacy UNKNOWN
}
