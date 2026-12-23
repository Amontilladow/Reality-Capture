import { describe, expect, it } from 'vitest';
import { QA_OUTCOMES, QA_STATUSES, QA_STATUS_BADGE_CLASS, QA_STATUS_LABELS, formatDate } from './qa-constants';

describe('qa-constants', () => {
  it('has a label and badge class for every status', () => {
    for (const s of QA_STATUSES) {
      expect(QA_STATUS_LABELS[s]).toBeTruthy();
      expect(QA_STATUS_BADGE_CLASS[s]).toBeTruthy();
    }
    expect(QA_STATUS_LABELS.passed_with_exceptions).toBe('Passed with exceptions');
  });

  it('limits recordable outcomes to pass / pass with exceptions / fail', () => {
    expect(QA_OUTCOMES).toEqual(['passed', 'passed_with_exceptions', 'failed']);
    expect(QA_OUTCOMES.every((o) => QA_STATUSES.includes(o))).toBe(true);
  });

  it('formats dates in en-GB short form and dashes missing ones', () => {
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('2026-03-05T12:00:00Z')).toBe('05 Mar 2026');
  });
});
