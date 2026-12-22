import { describe, it, expect } from 'vitest';
import {
  SITE_DRAWING_WORKFLOW_STATUSES,
  VALID_FOR_SITE_USE_STATUSES,
  SITE_DRAWING_SELECTABLE_STATUSES,
  SITE_DRAWING_SYNC_STATUSES,
  SITE_DRAWING_SYNC_LOG_STATUSES,
  SITE_DRAWING_OFFLINE_PACKAGE_STATUSES,
  SITE_DRAWING_DOCUMENT_CLASSIFICATIONS,
  SITE_DRAWING_EXTRACTION_STATUSES,
  SITE_DRAWING_IMPORT_BATCH_STATUSES,
  FIELD_VERIFICATION_STATES,
  SITE_DRAWING_ORG_MAPPING_ROLES,
  SITE_DRAWING_UNGROUPED_PACKAGE_KEY,
  rollUpPackageStatus,
  emptyPackageReason,
} from '../../../../packages/types/src/site-drawing.types';

const counts = (o: Partial<{ fileCount: number; createdCount: number; revisionCount: number; skippedCount: number; errorCount: number }>) => ({
  fileCount: 0, createdCount: 0, revisionCount: 0, skippedCount: 0, errorCount: 0, ...o,
});

describe('site-drawing.types constants', () => {
  it('valid-for-site and selectable statuses are real workflow statuses', () => {
    for (const s of [...VALID_FOR_SITE_USE_STATUSES, ...SITE_DRAWING_SELECTABLE_STATUSES]) {
      expect(SITE_DRAWING_WORKFLOW_STATUSES).toContain(s);
    }
    expect(VALID_FOR_SITE_USE_STATUSES).toEqual(['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION']);
    expect(VALID_FOR_SITE_USE_STATUSES).not.toContain('UNDER_REVIEW');
  });

  it('never offers superseded/withdrawn/unknown as selectable review codes', () => {
    expect(SITE_DRAWING_SELECTABLE_STATUSES).toEqual(['APPROVED', 'APPROVED_WITH_COMMENTS', 'REVISE_RESUBMIT', 'UNDER_REVIEW', 'REJECTED']);
    for (const s of ['SUPERSEDED', 'WITHDRAWN', 'UNKNOWN', 'APPROVED_FOR_CONSTRUCTION'] as const) {
      expect(SITE_DRAWING_SELECTABLE_STATUSES).not.toContain(s);
    }
  });

  it('other vocabularies hold their expected members', () => {
    expect(SITE_DRAWING_SYNC_STATUSES).toContain('NOT_APPLICABLE');
    expect(SITE_DRAWING_SYNC_LOG_STATUSES).toEqual(['SUCCESS', 'PARTIAL', 'FAILED']);
    expect(SITE_DRAWING_OFFLINE_PACKAGE_STATUSES).toContain('REMOVED');
    expect(SITE_DRAWING_DOCUMENT_CLASSIFICATIONS).toEqual(['CONSTRUCTION', 'FINAL', 'AS_BUILT']);
    expect(SITE_DRAWING_EXTRACTION_STATUSES).toEqual(['CONFIRMED', 'NEEDS_REVIEW', 'CONFLICT', 'MANUAL']);
    expect(SITE_DRAWING_IMPORT_BATCH_STATUSES).toContain('PROCESSING');
    expect(FIELD_VERIFICATION_STATES).toEqual(['VERIFIED', 'UNVERIFIED', 'MISSING']);
    expect(SITE_DRAWING_ORG_MAPPING_ROLES).toEqual(['originator', 'subcontractor']);
    expect(SITE_DRAWING_UNGROUPED_PACKAGE_KEY).toBe('ungrouped');
  });
});

describe('rollUpPackageStatus', () => {
  it('returns EMPTY when no status has drawings', () => {
    expect(rollUpPackageStatus({})).toBe('EMPTY');
    expect(rollUpPackageStatus({ APPROVED: 0, REJECTED: 0 })).toBe('EMPTY');
  });

  it('returns the single shared status, ignoring zero counts', () => {
    expect(rollUpPackageStatus({ APPROVED: 4 })).toBe('APPROVED');
    expect(rollUpPackageStatus({ APPROVED: 0, UNDER_REVIEW: 2 })).toBe('UNDER_REVIEW');
  });

  it('returns MIXED when more than one status is present', () => {
    expect(rollUpPackageStatus({ APPROVED: 1, REJECTED: 1 })).toBe('MIXED');
  });
});

describe('emptyPackageReason', () => {
  it('returns null when the package has drawings', () => {
    expect(emptyPackageReason({ drawingCount: 3, batchCounts: counts({ errorCount: 5 }) })).toBeNull();
  });

  it('explains a package with no batch counts', () => {
    expect(emptyPackageReason({ drawingCount: 0 })).toBe('No drawings are registered from this upload.');
  });

  it('says an upload is still processing', () => {
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'PENDING', batchCounts: counts({}) })).toBe('This upload is still being processed.');
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'PROCESSING', batchCounts: counts({ revisionCount: 2 }) })).toBe('This upload is still being processed.');
  });

  it('lists revisions, skips and failures with singular/plural wording', () => {
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'COMPLETED', batchCounts: counts({ revisionCount: 1, skippedCount: 2, errorCount: 1 }) })).toBe(
      'This upload added no new drawings: 1 new revision of drawings first registered in earlier uploads (shown in those packages); 2 files skipped as duplicates or unsupported; 1 file failed.',
    );
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'PARTIAL', batchCounts: counts({ revisionCount: 3 }) })).toBe(
      'This upload added no new drawings: 3 new revisions of drawings first registered in earlier uploads (shown in those packages).',
    );
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'FAILED', batchCounts: counts({ errorCount: 2 }) })).toBe(
      'This upload added no new drawings: 2 files failed.',
    );
  });

  it('falls back to the file count when nothing else happened', () => {
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'COMPLETED', batchCounts: counts({ fileCount: 1 }) })).toBe('This upload (1 file) registered no drawings.');
    expect(emptyPackageReason({ drawingCount: 0, batchStatus: 'COMPLETED', batchCounts: counts({ fileCount: 4 }) })).toBe('This upload (4 files) registered no drawings.');
  });
});
