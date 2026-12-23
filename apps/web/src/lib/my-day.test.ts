import { describe, it, expect } from 'vitest';
import { buildMyDay, buildImportant, buildPlanned } from './my-day';
import type { RankedItem, UserTask } from './api/workspace.api';

const task = (o: Partial<UserTask>): UserTask => ({
  id: 't', kind: 'task', title: 'T', description: null, notes: null, dueDate: null, dueTime: null, priority: 'medium', status: 'todo',
  completedAt: null, projectId: null, projectName: null, linkedType: null, linkedId: null, createdAt: '', updatedAt: '',
  color: null, pinned: false, remindMinutes: null, repeatRule: null, steps: [], sourceUrl: null,
  mine: true, assigneeId: 'me', assigneeName: null, assignedById: null, assignedByName: null,
  lastUpdateMessage: null, lastUpdateStatus: null, lastUpdateAt: null, lastUpdateBy: null, ...o,
});
const item = (o: Partial<RankedItem>): RankedItem => ({
  source: 'rfi', id: 'r', projectId: 'p', projectName: 'P', reference: 'RFI-1', title: 'Clarify', status: 'open', priority: 'high',
  dueDate: null, dueTime: null, relation: 'assigned', score: 0, dueState: 'none', daysOverdue: 0, reason: '', nextAction: '', ...o,
});
const label = () => 'RFI';
const TODAY = '2026-12-11';

describe('My Day', () => {
  it('includes own items due today or overdue, pinned items, and assigned records due today or overdue', () => {
    const r = buildMyDay(
      [task({ id: 'a', dueDate: TODAY }), task({ id: 'b', dueDate: '2026-12-09' }), task({ id: 'c', pinned: true }), task({ id: 'd', dueDate: '2026-12-12' }), task({ id: 'e' })],
      [item({ id: 'x', dueDate: TODAY }), item({ id: 'y', dueDate: '2026-12-20' }), item({ id: 'z' })], TODAY, label);
    expect(r.map((e) => e.key).sort()).toEqual(['rfi:x', 'task:a', 'task:b', 'task:c']);
  });
  it('leaves out completed items and orders overdue first, then by time, then priority', () => {
    const r = buildMyDay(
      [task({ id: 'done', dueDate: TODAY, status: 'done' }), task({ id: 'late', dueDate: '2026-12-01' }),
        task({ id: 'pm', dueDate: TODAY, dueTime: '15:00' }), task({ id: 'am', dueDate: TODAY, dueTime: '09:00' }), task({ id: 'nt', dueDate: TODAY, priority: 'critical' })], [], TODAY, label);
    expect(r.map((e) => e.key)).toEqual(['task:late', 'task:am', 'task:pm', 'task:nt']);
  });
});

describe('Important', () => {
  it('lists only open high or critical own items', () => {
    const r = buildImportant([task({ id: 'h', priority: 'high' }), task({ id: 'c', priority: 'critical' }), task({ id: 'm' }), task({ id: 'd', priority: 'high', status: 'done' })]);
    expect(r.map((e) => e.key).sort()).toEqual(['task:c', 'task:h']);
  });
});

describe('Planned', () => {
  it('groups dated items by how soon they are and drops empty groups and undated items', () => {
    const g = buildPlanned(
      [task({ id: 'o', dueDate: '2026-12-10' }), task({ id: 't', dueDate: TODAY }), task({ id: 'n', dueDate: '2026-12-12' }), task({ id: 'w', dueDate: '2026-12-16' }), task({ id: 'l', dueDate: '2027-01-30' }), task({ id: 'u' })],
      [item({ id: 'rr', dueDate: '2026-12-12' })], TODAY, label);
    expect(g.map((x) => x.key)).toEqual(['overdue', 'today', 'tomorrow', 'week', 'later']);
    expect(g.find((x) => x.key === 'tomorrow')?.entries.map((e) => e.key).sort()).toEqual(['rfi:rr', 'task:n']);
    expect(g.flatMap((x) => x.entries).some((e) => e.key === 'task:u')).toBe(false);
  });
  it('returns nothing when no item has a due date', () => {
    expect(buildPlanned([task({})], [], TODAY, label)).toEqual([]);
  });
});
