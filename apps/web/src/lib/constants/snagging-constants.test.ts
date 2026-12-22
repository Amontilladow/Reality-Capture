import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SNAG_STATUSES, SNAG_PRIORITIES, SNAG_STATUS_LABELS, SNAG_STATUS_BADGE_CLASS, SNAG_PRIORITY_LABELS, SNAG_PRIORITY_BADGE_CLASS,
  isSnagOverdue, formatDate, formatDateTime, SNAG_MANAGER_ROLES, isSnagManager, TIMER_BADGE_CLASS, getSnagDeadlineTimer,
} from './snagging-constants';
import { TONE_CLASS } from '../status-tone';

const NOW = new Date('2026-06-15T12:00:00Z');
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

describe('snagging constants', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it('labels every status and priority', () => {
    expect(SNAG_STATUSES.map((s) => SNAG_STATUS_LABELS[s])).toEqual(['Open', 'Fixed', 'Verified', 'Void']);
    expect(SNAG_PRIORITIES.map((p) => SNAG_PRIORITY_LABELS[p])).toEqual(['Critical', 'High', 'Medium', 'Low']);
  });

  it('derives badge classes from the shared status tones', () => {
    expect(SNAG_STATUS_BADGE_CLASS).toEqual({
      open: TONE_CLASS.danger, fixed: TONE_CLASS.progress, verified: TONE_CLASS.success, void: TONE_CLASS.neutral,
    });
    expect(SNAG_PRIORITY_BADGE_CLASS.critical).toBe(TONE_CLASS.critical);
    expect(SNAG_PRIORITY_BADGE_CLASS.low).toBe(TONE_CLASS.neutral);
  });

  it('counts a snag as overdue only while it is open or fixed and past its due date', () => {
    expect(isSnagOverdue(undefined, 'open')).toBe(false);
    expect(isSnagOverdue(hoursFromNow(-1), 'open')).toBe(true);
    expect(isSnagOverdue(hoursFromNow(-1), 'fixed')).toBe(true);
    expect(isSnagOverdue(hoursFromNow(-1), 'verified')).toBe(false);
    expect(isSnagOverdue(hoursFromNow(-1), 'void')).toBe(false);
    expect(isSnagOverdue(hoursFromNow(5), 'open')).toBe(false);
  });

  it('formats dates in en-GB with a dash for missing values', () => {
    expect(formatDate()).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDate('2026-03-05T10:00:00Z')).toBe('05 Mar 2026');
    expect(formatDateTime('2026-03-05T10:00:00Z')).toMatch(/^05 Mar 2026,? \d{2}:\d{2}$/);
  });

  it('lets only company admins and engineering managers use manager actions', () => {
    expect(SNAG_MANAGER_ROLES).toEqual(['company_admin', 'engineering_manager']);
    expect(isSnagManager('company_admin')).toBe(true);
    expect(isSnagManager('engineering_manager')).toBe(true);
    expect(isSnagManager('project_engineer')).toBe(false);
    expect(isSnagManager(undefined)).toBe(false);
  });

  it('shows Closed for verified and void snags regardless of due date', () => {
    expect(getSnagDeadlineTimer(hoursFromNow(-100), 'verified')).toEqual({ state: 'closed', label: 'Closed' });
    expect(getSnagDeadlineTimer(undefined, 'void')).toEqual({ state: 'closed', label: 'Closed' });
  });

  it('shows No due date for an active snag without one', () => {
    expect(getSnagDeadlineTimer(undefined, 'open')).toEqual({ state: 'ok', label: 'No due date' });
  });

  it('counts down overdue snags in days, or hours when under a day', () => {
    expect(getSnagDeadlineTimer(hoursFromNow(-50), 'open')).toEqual({ state: 'overdue', label: 'Overdue 2d' });
    expect(getSnagDeadlineTimer(hoursFromNow(-5), 'fixed')).toEqual({ state: 'overdue', label: 'Overdue 5h' });
    // Under an hour still reads as at least 1h.
    expect(getSnagDeadlineTimer(hoursFromNow(-0.2), 'open')).toEqual({ state: 'overdue', label: 'Overdue 1h' });
  });

  it('warns when 48 hours or less remain', () => {
    expect(getSnagDeadlineTimer(hoursFromNow(30), 'open')).toEqual({ state: 'warn', label: '1d 6h' });
    expect(getSnagDeadlineTimer(hoursFromNow(3), 'open')).toEqual({ state: 'warn', label: '3h left' });
    expect(getSnagDeadlineTimer(hoursFromNow(0.5), 'open')).toEqual({ state: 'warn', label: '1h left' });
    expect(getSnagDeadlineTimer(hoursFromNow(48), 'open').state).toBe('warn');
  });

  it('is ok with more than 48 hours left', () => {
    expect(getSnagDeadlineTimer(hoursFromNow(75), 'open')).toEqual({ state: 'ok', label: '3d 3h' });
    expect(Object.keys(TIMER_BADGE_CLASS).sort()).toEqual(['closed', 'ok', 'overdue', 'warn']);
    expect(TIMER_BADGE_CLASS.overdue).toContain('text-danger');
  });
});
