import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildToday, relativeTime, type AgendaItem } from './todayModel';

const item = (o: Partial<AgendaItem> & { key: string }): AgendaItem => ({
  source: 'issue', id: o.key, title: o.key, reference: null, date: '2026-12-18', time: null, status: 'open',
  priority: null, done: false, mine: true, projectId: 'p', projectName: 'P', ...o,
});

test('splits into overdue, up next, anytime and done, in order', () => {
  const s = buildToday([
    item({ key: 'late', date: '2026-12-16' }),
    item({ key: 'b', time: '14:00' }),
    item({ key: 'a', time: '09:30' }),
    item({ key: 'free' }),
    item({ key: 'fin', done: true, time: '08:00' }),
  ], '2026-12-18');
  assert.deepEqual(s.map((x) => [x.key, x.data.map((i) => i.key)]), [
    ['overdue', ['late']], ['upNext', ['a', 'b']], ['anytime', ['free']], ['done', ['fin']],
  ]);
});

test("leaves out other people's deadlines, deferred items and finished overdue items; drops empty sections", () => {
  const s = buildToday([
    item({ key: 'theirs', mine: false }),
    item({ key: 'meeting', source: 'event', mine: false, time: '11:00' }),
    item({ key: 'deferred', time: '10:00' }),
    item({ key: 'old-done', date: '2026-12-10', done: true }),
  ], '2026-12-18', new Set(['deferred']));
  assert.deepEqual(s.map((x) => [x.key, x.data.map((i) => i.key)]), [['upNext', ['meeting']]]);
  assert.deepEqual(buildToday([], '2026-12-18'), []);
});

test('an event dated before today is not shown as overdue', () => {
  assert.deepEqual(buildToday([item({ key: 'm', source: 'event', mine: false, date: '2026-12-17' })], '2026-12-18'), []);
});

test('relative time wording', () => {
  assert.equal(relativeTime(null, '09:00'), null);
  assert.equal(relativeTime('09:00', '09:00'), 'now');
  assert.equal(relativeTime('09:25', '09:00'), 'in 25 min');
  assert.equal(relativeTime('11:00', '09:00'), 'in 2 h');
  assert.equal(relativeTime('11:30', '09:00'), 'in 2 h 30 min');
  assert.equal(relativeTime('08:40', '09:00'), '20 min ago');
  assert.equal(relativeTime('07:00', '09:00'), 'earlier');
});
