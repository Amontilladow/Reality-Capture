import { describe, expect, it } from 'vitest';
import { siteDrawingOverlay, WORKFLOW_STATUS_LABELS, isValidForSiteUse, needsApprovalWarning } from './siteDrawingDisplay';
import { SITE_DRAWING_SELECTABLE_STATUSES } from '../../lib/api/site-drawings.api';

// The PDF viewer's on-canvas status stamp (brief: "system-generated digital
// status overlays... without modifying the original consultant-issued
// PDF") is computed by this function alone; SiteDrawingPdfViewer just
// draws whatever it returns. Covering the mapping here is covering the
// actual decision logic without needing a canvas/pdf.js in the test
// environment.
describe('siteDrawingOverlay (review codes)', () => {
  const base = { workflowStatus: 'APPROVED' as const, isSuperseded: false, documentClassification: 'CONSTRUCTION' as const };
  const o = (over: object) => siteDrawingOverlay({ ...base, ...over });

  it('Code A and Code B both get the green Approved for Construction stamp', () => {
    for (const workflowStatus of ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION'] as const) {
      const overlay = o({ workflowStatus });
      expect(overlay.lines).toEqual(['APPROVED', 'FOR CONSTRUCTION']);
      expect(overlay.color).toBe('#06693a');
    }
  });

  it('Code C is a red Revise & Resubmit stamp', () => {
    expect(o({ workflowStatus: 'REVISE_RESUBMIT' })).toMatchObject({ lines: ['REVISE &', 'RESUBMIT'], color: '#dc2626' });
  });

  it('Code UR is a yellow stamp and Code D a black Rejected stamp', () => {
    expect(o({ workflowStatus: 'UNDER_REVIEW' })).toMatchObject({ lines: ['UNDER REVIEW'], color: '#eab308' });
    expect(o({ workflowStatus: 'REJECTED' })).toMatchObject({ lines: ['REJECTED'], color: '#111111' });
  });

  it('a superseded revision always gets the maroon Superseded stamp, whatever its code', () => {
    for (const workflowStatus of ['APPROVED', 'APPROVED_WITH_COMMENTS', 'REVISE_RESUBMIT', 'UNDER_REVIEW', 'REJECTED'] as const) {
      expect(o({ workflowStatus, isSuperseded: true })).toMatchObject({ lines: ['SUPERSEDED'], color: '#780a45' });
    }
  });

  it('FINAL and AS-BUILT keep the teal classification stamp over an approval', () => {
    expect(o({ documentClassification: 'FINAL' }).color).toBe('#0f766e');
    expect(o({ documentClassification: 'AS_BUILT' }).lines).toEqual(['AS-BUILT']);
  });

  it('only the five codes are selectable, in order, and Superseded is never one of them', () => {
    expect([...SITE_DRAWING_SELECTABLE_STATUSES]).toEqual(['APPROVED', 'APPROVED_WITH_COMMENTS', 'REVISE_RESUBMIT', 'UNDER_REVIEW', 'REJECTED']);
  });

  it('Code B is valid for site use; Code C is not and shows the approval warning', () => {
    expect(isValidForSiteUse('APPROVED_WITH_COMMENTS')).toBe(true);
    expect(isValidForSiteUse('REVISE_RESUBMIT')).toBe(false);
    expect(needsApprovalWarning('REVISE_RESUBMIT')).toBe(true);
  });

  it('legacy values display as the code they map to, so only the five codes and Superseded ever show', () => {
    expect(WORKFLOW_STATUS_LABELS.UNKNOWN).toBe('Code UR – Under review');
    expect(WORKFLOW_STATUS_LABELS.WITHDRAWN).toBe('Code D – Rejected');
    expect(WORKFLOW_STATUS_LABELS.APPROVED_FOR_CONSTRUCTION).toBe('Code A – Approved');
    expect(o({ workflowStatus: 'UNKNOWN' }).lines).toEqual(['UNDER REVIEW']);
    expect(o({ workflowStatus: 'WITHDRAWN' }).lines).toEqual(['REJECTED']);
  });
});
