import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  DEFAULT_REGISTER_FILTERS, hasActiveFilters, isOpenRiskStatus, isOverdue, ownerNameMap, dueDateTone,
  formatDueDate, riskRef, disciplineLabel, applyRegisterFilters, sortRegister, attentionRank,
} from './riskDisplay';
import type { Risk } from '../../lib/api/risk.api';

const NOW = new Date('2026-06-15T12:00:00Z').getTime();
const DAY = 86400000;

function risk(over: Partial<Risk>): Risk {
  return {
    id: 'abcdef123456', title: 'Crane collapse', category: 'Safety', level: 'LOW', status: 'OPEN', score: 10,
    lastCalculatedAt: new Date(NOW).toISOString(), ...over,
  } as Risk;
}

describe('riskDisplay', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it('hasActiveFilters is false for defaults and true for each filter', () => {
    expect(hasActiveFilters(DEFAULT_REGISTER_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_REGISTER_FILTERS, levels: ['HIGH'] })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_REGISTER_FILTERS, owner: 'UNASSIGNED' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_REGISTER_FILTERS, cellRiskIds: [] })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_REGISTER_FILTERS, search: 'x' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_REGISTER_FILTERS, activeOnly: true })).toBe(true);
  });

  it('treats RESOLVED and CLOSED as not open', () => {
    expect(isOpenRiskStatus('OPEN' as never)).toBe(true);
    expect(isOpenRiskStatus('RESOLVED' as never)).toBe(false);
    expect(isOpenRiskStatus('CLOSED' as never)).toBe(false);
  });

  it('isOverdue needs an open status and a past due date', () => {
    expect(isOverdue(risk({ dueDate: new Date(NOW - DAY).toISOString() }))).toBe(true);
    expect(isOverdue(risk({ dueDate: new Date(NOW + DAY).toISOString() }))).toBe(false);
    expect(isOverdue(risk({ dueDate: new Date(NOW - DAY).toISOString(), status: 'CLOSED' as never }))).toBe(false);
    expect(isOverdue(risk({}))).toBe(false);
  });

  it('dueDateTone bands overdue, within 3 days, later and none', () => {
    expect(dueDateTone(risk({ dueDate: new Date(NOW - 1000).toISOString() }))).toBe('overdue');
    expect(dueDateTone(risk({ dueDate: new Date(NOW + 2 * DAY).toISOString() }))).toBe('soon');
    expect(dueDateTone(risk({ dueDate: new Date(NOW + 5 * DAY).toISOString() }))).toBe('normal');
    expect(dueDateTone(risk({}))).toBe('none');
    expect(dueDateTone(risk({ dueDate: new Date(NOW - DAY).toISOString(), status: 'RESOLVED' as never }))).toBe('none');
  });

  it('ownerNameMap joins names, falls back to email then Unknown', () => {
    const map = ownerNameMap([
      { userId: 'u1', firstName: 'Sara', lastName: 'Ali', email: 's@x.com' },
      { userId: 'u2', firstName: '', lastName: '', email: 'e@x.com' },
      { userId: 'u3' },
    ] as never);
    expect(map.get('u1')).toBe('Sara Ali');
    expect(map.get('u2')).toBe('e@x.com');
    expect(map.get('u3')).toBe('Unknown');
  });

  it('formats due dates and refs', () => {
    expect(formatDueDate(undefined)).toBe('—');
    expect(formatDueDate('2026-06-20T00:00:00Z')).toMatch(/2026/);
    expect(riskRef(risk({ id: 'abcdef9999' }))).toBe('R-ABCDEF');
  });

  it('disciplineLabel maps enum values and passes unknowns through', () => {
    expect(disciplineLabel('INTERIOR_DESIGN')).toBe('Interior Design');
    expect(disciplineLabel('INFRA')).toBe('Infrastructure');
    expect(disciplineLabel('UNSPECIFIED')).toBe('Unspecified');
    expect(disciplineLabel('WEIRD')).toBe('WEIRD');
    expect(disciplineLabel(undefined)).toBe('Unspecified');
  });

  it('applyRegisterFilters applies each filter', () => {
    const rs = [
      risk({ id: 'a', level: 'HIGH', ownerId: 'u1', discipline: 'CIVIL' as never }),
      risk({ id: 'b', level: 'LOW', status: 'CLOSED' as never }),
      risk({ id: 'c', level: 'CRITICAL', dueDate: new Date(NOW - DAY).toISOString(), locationLabel: 'Grid C4' }),
    ];
    const ids = (f: Partial<typeof DEFAULT_REGISTER_FILTERS>) => applyRegisterFilters(rs, { ...DEFAULT_REGISTER_FILTERS, ...f }).map((r) => r.id);
    expect(ids({})).toEqual(['a', 'b', 'c']);
    expect(ids({ levels: ['HIGH', 'CRITICAL'] })).toEqual(['a', 'c']);
    expect(ids({ statuses: ['CLOSED' as never] })).toEqual(['b']);
    expect(ids({ activeOnly: true })).toEqual(['a', 'c']);
    expect(ids({ discipline: 'CIVIL' })).toEqual(['a']);
    expect(ids({ discipline: 'UNSPECIFIED' })).toEqual(['b', 'c']);
    expect(ids({ owner: 'UNASSIGNED' })).toEqual(['b', 'c']);
    expect(ids({ owner: 'u1' })).toEqual(['a']);
    expect(ids({ overdueOnly: true })).toEqual(['c']);
    expect(ids({ cellRiskIds: ['b'] })).toEqual(['b']);
    expect(ids({ search: 'grid c4' })).toEqual(['c']);
  });

  it('sortRegister sorts by score, severity, due date (missing last) and updated', () => {
    const rs = [
      risk({ id: 'a', score: 5, level: 'HIGH', dueDate: '2026-07-01', lastCalculatedAt: '2026-01-02' }),
      risk({ id: 'b', score: 50, level: 'LOW', lastCalculatedAt: '2026-01-03' }),
      risk({ id: 'c', score: 20, level: 'CRITICAL', dueDate: '2026-06-20', lastCalculatedAt: '2026-01-01' }),
    ];
    expect(sortRegister(rs, 'score', 'desc').map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(sortRegister(rs, 'severity', 'asc').map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(sortRegister(rs, 'dueDate', 'asc').map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(sortRegister(rs, 'updated', 'desc').map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(rs.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('attentionRank orders overdue severe first and plain risks last', () => {
    const past = new Date(NOW - DAY).toISOString();
    expect(attentionRank(risk({ level: 'CRITICAL', dueDate: past, ownerId: 'u' }))).toBe(0);
    expect(attentionRank(risk({ level: 'LOW', dueDate: past, ownerId: 'u' }))).toBe(1);
    expect(attentionRank(risk({ level: 'HIGH' }))).toBe(2);
    expect(attentionRank(risk({ level: 'HIGH', ownerId: 'u' }))).toBe(3);
    expect(attentionRank(risk({ level: 'LOW' }))).toBe(4);
    expect(attentionRank(risk({ level: 'LOW', ownerId: 'u' }))).toBe(5);
  });
});
