import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QAQC_ADMIN_ROLES, QAQC_ISSUE_ROLES, QAQC_RESPOND_ROLES, QAQC_CONFIRM_ROLES_BY_KIND } from '@engineeringos/types';
import {
  QAQC_RECORD_TYPES, QAQC_PRIORITIES, QAQC_PRIORITY_LABELS, QAQC_PRIORITY_TONE, QAQC_STATUS_LABELS, QAQC_STATUS_TONE,
  QAQC_STATUS_BADGE_CLASS, QAQC_RECORD_TYPE_LABELS, QAQC_RECORD_TYPE_SHORT_LABELS, isQaqcOverdue, formatDate, formatDateTime,
  QAQC_ISSUE_ROLES_BY_TYPE, QAQC_RESPOND_ROLES_BY_TYPE, QAQC_CONFIRM_ROLES_BY_TYPE,
} from './qaqc-constants';
import { PRIORITY_TONE, TONE_CLASS } from '../status-tone';

describe('QA/QC constants', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T12:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('labels the four record types in full and short form', () => {
    expect([...QAQC_RECORD_TYPES]).toEqual(['ncr', 'sor', 'wir', 'mir']);
    expect(QAQC_RECORD_TYPES.map((t) => QAQC_RECORD_TYPE_SHORT_LABELS[t])).toEqual(['NCR', 'SOR', 'WIR', 'MIR']);
    expect(QAQC_RECORD_TYPE_LABELS.ncr).toBe('Non-Conformance Report');
    expect(QAQC_RECORD_TYPE_LABELS.mir).toBe('Material Inspection Request');
  });

  it('labels priorities and statuses and uses the shared priority tones', () => {
    expect(QAQC_PRIORITIES.map((p) => QAQC_PRIORITY_LABELS[p])).toEqual(['Critical', 'High', 'Medium', 'Low']);
    expect(QAQC_PRIORITY_TONE).toBe(PRIORITY_TONE);
    expect(QAQC_STATUS_LABELS.pending_confirmation).toBe('Pending confirmation');
    expect(Object.keys(QAQC_STATUS_LABELS).sort()).toEqual(Object.keys(QAQC_STATUS_TONE).sort());
  });

  it('builds status badge classes from the status tones', () => {
    expect(QAQC_STATUS_BADGE_CLASS).toEqual({
      open: TONE_CLASS.danger, pending_confirmation: TONE_CLASS.progress, closed: TONE_CLASS.neutral, reopened: TONE_CLASS.warning,
    });
  });

  it('treats any non-closed record past its due date as overdue', () => {
    expect(isQaqcOverdue(undefined, 'open')).toBe(false);
    expect(isQaqcOverdue('2026-06-14T00:00:00Z', 'open')).toBe(true);
    expect(isQaqcOverdue('2026-06-14T00:00:00Z', 'reopened')).toBe(true);
    expect(isQaqcOverdue('2026-06-14T00:00:00Z', 'pending_confirmation')).toBe(true);
    expect(isQaqcOverdue('2026-06-14T00:00:00Z', 'closed')).toBe(false);
    expect(isQaqcOverdue('2026-06-20T00:00:00Z', 'open')).toBe(false);
  });

  it('formats dates with a dash for missing values', () => {
    expect(formatDate()).toBe('—');
    expect(formatDateTime()).toBe('—');
    expect(formatDate('2026-12-01T08:00:00Z')).toBe('01 Dec 2026');
    expect(formatDateTime('2026-12-01T08:00:00Z')).toMatch(/^01 Dec 2026,? \d{2}:\d{2}$/);
  });

  it('adds admins to the server role lists for issuing, responding and confirming', () => {
    for (const type of QAQC_RECORD_TYPES) {
      expect(QAQC_ISSUE_ROLES_BY_TYPE[type]).toEqual([...QAQC_ISSUE_ROLES[type], ...QAQC_ADMIN_ROLES]);
      expect(QAQC_RESPOND_ROLES_BY_TYPE[type]).toEqual([...QAQC_RESPOND_ROLES[type], ...QAQC_ADMIN_ROLES]);
      expect(QAQC_CONFIRM_ROLES_BY_TYPE[type]).toEqual([...QAQC_CONFIRM_ROLES_BY_KIND[type], ...QAQC_ADMIN_ROLES]);
      expect(QAQC_ISSUE_ROLES_BY_TYPE[type]).toEqual(expect.arrayContaining(['company_admin', 'super_admin']));
    }
  });

  it('swaps issuers and responders between NCR/SOR and WIR/MIR', () => {
    // The Engineering Manager may also raise an NCR, not an SOR.
    expect([...QAQC_ISSUE_ROLES_BY_TYPE.ncr].sort()).toEqual([...QAQC_ISSUE_ROLES_BY_TYPE.sor, 'engineering_manager'].sort());
    // WIRs and MIRs come from the same people, never the Project Manager or Project Director.
    expect(QAQC_ISSUE_ROLES_BY_TYPE.mir).toEqual(QAQC_ISSUE_ROLES_BY_TYPE.wir);
    for (const role of ['project_manager', 'project_director']) expect(QAQC_ISSUE_ROLES_BY_TYPE.wir).not.toContain(role);
    const ncrIssuers = QAQC_ISSUE_ROLES.ncr;
    for (const role of ncrIssuers.filter((r) => r !== 'engineering_manager')) expect(QAQC_RESPOND_ROLES_BY_TYPE.wir).toContain(role);
    for (const role of ['construction_manager', 'technical_director'] as const) expect(QAQC_RESPOND_ROLES_BY_TYPE.ncr).toContain(role);
  });
});
