import { describe, it, expect } from 'vitest';
import { siteDrawingOverlay, supersededWatermarkLine } from '../../../../packages/types/src/site-drawing-stamp';
import type { SiteDrawingWorkflowStatus, SiteDrawingDocumentClassification } from '../../../../packages/types/src/site-drawing.types';

const rev = (workflowStatus: SiteDrawingWorkflowStatus, opts: { isSuperseded?: boolean; documentClassification?: SiteDrawingDocumentClassification } = {}) => ({
  workflowStatus,
  isSuperseded: opts.isSuperseded ?? false,
  documentClassification: opts.documentClassification ?? ('CONSTRUCTION' as SiteDrawingDocumentClassification),
});

describe('siteDrawingOverlay', () => {
  it('superseded outranks every other status, classification and category', () => {
    for (const cat of ['SITE_DRAWING', 'MAIN_CONTRACTOR_MATERIAL', null] as const) {
      expect(siteDrawingOverlay(rev('APPROVED', { isSuperseded: true, documentClassification: 'AS_BUILT' }), cat))
        .toEqual({ label: 'SUPERSEDED', lines: ['SUPERSEDED'], color: '#780a45' });
    }
  });

  it('rejected and withdrawn print REJECTED (Code D), revise-and-resubmit prints two lines (Code C)', () => {
    expect(siteDrawingOverlay(rev('REJECTED'))).toEqual({ label: 'CODE D — REJECTED', lines: ['REJECTED'], color: '#111111' });
    expect(siteDrawingOverlay(rev('WITHDRAWN')).label).toBe('CODE D — REJECTED');
    expect(siteDrawingOverlay(rev('REVISE_RESUBMIT'))).toEqual({ label: 'CODE C — REVISE & RESUBMIT', lines: ['REVISE &', 'RESUBMIT'], color: '#dc2626' });
  });

  it('only a site drawing is APPROVED FOR CONSTRUCTION; the default category is a site drawing', () => {
    const afc = { label: 'APPROVED FOR CONSTRUCTION', lines: ['APPROVED', 'FOR CONSTRUCTION'], color: '#06693a' };
    for (const s of ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION'] as const) {
      expect(siteDrawingOverlay(rev(s))).toEqual(afc);
      expect(siteDrawingOverlay(rev(s), null)).toEqual(afc);
      expect(siteDrawingOverlay(rev(s), 'SITE_DRAWING')).toEqual(afc);
    }
  });

  it('other document categories print Code A APPROVED or Code B APPROVED WITH COMMENTS, ahead of classification', () => {
    const other = 'METHOD_STATEMENT' as const;
    expect(siteDrawingOverlay(rev('APPROVED', { documentClassification: 'FINAL' }), other)).toEqual({ label: 'CODE A — APPROVED', lines: ['APPROVED'], color: '#06693a' });
    expect(siteDrawingOverlay(rev('APPROVED_FOR_CONSTRUCTION'), other).label).toBe('CODE A — APPROVED');
    expect(siteDrawingOverlay(rev('APPROVED_WITH_COMMENTS'), other)).toEqual({ label: 'CODE B — APPROVED WITH COMMENTS', lines: ['APPROVED', 'WITH COMMENTS'], color: '#06693a' });
  });

  it('for site drawings, AS_BUILT and FINAL classifications override a plain approval', () => {
    expect(siteDrawingOverlay(rev('APPROVED', { documentClassification: 'AS_BUILT' }))).toEqual({ label: 'AS-BUILT', lines: ['AS-BUILT'], color: '#0f766e' });
    expect(siteDrawingOverlay(rev('UNDER_REVIEW', { documentClassification: 'FINAL' }))).toEqual({ label: 'FINAL', lines: ['FINAL'], color: '#0f766e' });
  });

  it('anything left (under review, unknown) is Code UR, for every category', () => {
    const ur = { label: 'CODE UR — UNDER REVIEW', lines: ['UNDER REVIEW'], color: '#eab308' };
    expect(siteDrawingOverlay(rev('UNDER_REVIEW'))).toEqual(ur);
    expect(siteDrawingOverlay(rev('UNKNOWN'))).toEqual(ur);
    expect(siteDrawingOverlay(rev('UNDER_REVIEW'), 'SUBCONTRACTOR_MATERIAL')).toEqual(ur);
  });
});

describe('supersededWatermarkLine', () => {
  it('says NOT FOR CONSTRUCTION for drawings (and by default) and NOT FOR USE for other documents', () => {
    expect(supersededWatermarkLine()).toBe('NOT FOR CONSTRUCTION');
    expect(supersededWatermarkLine(null)).toBe('NOT FOR CONSTRUCTION');
    expect(supersededWatermarkLine('SITE_DRAWING')).toBe('NOT FOR CONSTRUCTION');
    expect(supersededWatermarkLine('MAIN_CONTRACTOR_CALCULATION')).toBe('NOT FOR USE');
  });
});
