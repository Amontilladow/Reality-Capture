import { describe, it, expect } from 'vitest';
import {
  ISSUE_STATUSES,
  ISSUE_OPERATIONAL_CLOSE_ROLES,
  ISSUE_FINAL_STATUSES,
  PRIORITY_LEVELS,
  isFinalIssueStatus,
  ISSUE_TYPES,
  ISSUE_TYPE_LABELS,
  ISSUE_DISCIPLINES,
  ISSUE_DISCIPLINE_LABELS,
  ISSUE_CATEGORIES,
  ISSUE_CATEGORY_LABELS,
} from '../../../../packages/types/src/issue.types';
import { COMPANY_ROLES } from '../../../../packages/types/src/user.types';

describe('issue.types statuses', () => {
  it('lists every status once in display order', () => {
    expect(ISSUE_STATUSES).toEqual([
      'open', 'assigned', 'in_progress', 'under_review', 'pending_verification',
      'waiting_for_information', 'resolved', 'closed', 'reopened', 'void',
    ]);
  });

  it('final statuses are resolved, closed and void', () => {
    expect(ISSUE_FINAL_STATUSES).toEqual(['resolved', 'closed', 'void']);
    for (const s of ISSUE_FINAL_STATUSES) expect(ISSUE_STATUSES).toContain(s);
  });

  it('isFinalIssueStatus', () => {
    expect(isFinalIssueStatus('resolved')).toBe(true);
    expect(isFinalIssueStatus('closed')).toBe(true);
    expect(isFinalIssueStatus('void')).toBe(true);
    expect(isFinalIssueStatus('open')).toBe(false);
    expect(isFinalIssueStatus('pending_verification')).toBe(false);
    expect(isFinalIssueStatus('')).toBe(false);
    expect(isFinalIssueStatus(null)).toBe(false);
    expect(isFinalIssueStatus(undefined)).toBe(false);
    expect(isFinalIssueStatus('CLOSED')).toBe(false);
  });

  it('priority levels', () => {
    expect(PRIORITY_LEVELS).toEqual(['critical', 'high', 'medium', 'low']);
  });
});

describe('issue.types operational close roles', () => {
  it('are unique and real company roles', () => {
    expect(new Set(ISSUE_OPERATIONAL_CLOSE_ROLES).size).toBe(ISSUE_OPERATIONAL_CLOSE_ROLES.length);
    for (const r of ISSUE_OPERATIONAL_CLOSE_ROLES) expect(COMPANY_ROLES as readonly string[]).toContain(r);
    expect(ISSUE_OPERATIONAL_CLOSE_ROLES).toContain('bim_manager');
    expect(ISSUE_OPERATIONAL_CLOSE_ROLES).not.toContain('super_admin');
  });
});

describe('issue.types labels', () => {
  it('type labels cover every type', () => {
    expect(Object.keys(ISSUE_TYPE_LABELS).sort()).toEqual([...ISSUE_TYPES].sort());
    expect(ISSUE_TYPE_LABELS.rfi).toBe('RFI');
    expect(ISSUE_TYPE_LABELS.coordination_clash).toBe('Coordination clash');
  });

  it('discipline labels cover every discipline', () => {
    expect(Object.keys(ISSUE_DISCIPLINE_LABELS).sort()).toEqual([...ISSUE_DISCIPLINES].sort());
    expect(ISSUE_DISCIPLINE_LABELS.ARC).toBe('Architectural');
    expect(ISSUE_DISCIPLINE_LABELS.INFRA).toBe('Infrastructure');
  });

  it('category labels cover every category', () => {
    expect(Object.keys(ISSUE_CATEGORY_LABELS).sort()).toEqual([...ISSUE_CATEGORIES].sort());
    expect(ISSUE_CATEGORY_LABELS.bim_modeling_issue).toBe('BIM Modeling Issue');
    expect(ISSUE_CATEGORY_LABELS.client_comment).toBe('Client comment');
  });
});
