import { evaluateBulkCandidate, type BulkCandidate } from './bulk-status-rules';

const base: BulkCandidate = {
  drawingId: 'd1', drawingNumber: 'COL-001', drawingTitle: 'Columns', currentRevisionId: 'r1', revisionNumber: 'B',
  revisionSuperseded: false, extractionStatus: 'CONFIRMED', currentStatus: 'UNDER_REVIEW', openConflicts: 0,
};

describe('bulk status eligibility rules', () => {
  it('a clean drawing with a different status is eligible', () => {
    expect(evaluateBulkCandidate(base, 'APPROVED')).toEqual({ kind: 'eligible' });
    expect(evaluateBulkCandidate({ ...base, extractionStatus: 'MANUAL' }, 'APPROVED')).toEqual({ kind: 'eligible' });
  });
  it('a drawing already at the target status is unchanged, not excluded', () => {
    expect(evaluateBulkCandidate({ ...base, currentStatus: 'APPROVED' }, 'APPROVED')).toEqual({ kind: 'unchanged' });
  });
  it.each([
    ['unknown id', undefined, 'NOT_FOUND'],
    ['no current revision', { ...base, currentRevisionId: null }, 'NO_CURRENT_REVISION'],
    ['superseded revision', { ...base, revisionSuperseded: true }, 'SUPERSEDED_REVISION'],
    ['withdrawn drawing', { ...base, currentStatus: 'WITHDRAWN' as const }, 'WITHDRAWN_OR_SUPERSEDED_DRAWING'],
    ['superseded drawing', { ...base, currentStatus: 'SUPERSEDED' as const }, 'WITHDRAWN_OR_SUPERSEDED_DRAWING'],
    ['extraction conflict', { ...base, extractionStatus: 'CONFLICT' as const }, 'EXTRACTION_CONFLICT'],
    ['open revision conflict', { ...base, openConflicts: 1 }, 'OPEN_REVISION_CONFLICT'],
    ['extraction awaiting review', { ...base, extractionStatus: 'NEEDS_REVIEW' as const }, 'EXTRACTION_NEEDS_REVIEW'],
  ])('%s is excluded with a reason', (_n, c, code) => {
    const v = evaluateBulkCandidate(c as BulkCandidate | undefined, 'APPROVED');
    expect(v).toMatchObject({ kind: 'excluded', code });
    expect((v as { reason: string }).reason.length).toBeGreaterThan(10);
  });
  it('review and conflict exclusions apply to EVERY target status, and win over "already that status"', () => {
    for (const target of ['APPROVED', 'APPROVED_FOR_CONSTRUCTION', 'REJECTED', 'UNDER_REVIEW'] as const) {
      expect(evaluateBulkCandidate({ ...base, extractionStatus: 'NEEDS_REVIEW', currentStatus: target }, target)).toMatchObject({ kind: 'excluded' });
      expect(evaluateBulkCandidate({ ...base, openConflicts: 2 }, target)).toMatchObject({ kind: 'excluded' });
    }
  });
});
