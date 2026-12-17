import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, groupByDay } from './groupByDay';

const now = new Date(2026, 11, 17, 15, 0, 0);

test('labels today, yesterday and older days', () => {
  assert.equal(dayLabel(new Date(2026, 11, 17, 1).toISOString(), now), 'Today');
  assert.equal(dayLabel(new Date(2026, 11, 16, 23).toISOString(), now), 'Yesterday');
  assert.equal(dayLabel('garbage', now), 'Earlier');
  assert.match(dayLabel(new Date(2026, 10, 3).toISOString(), now), /3 Nov/);
});

test('groups consecutive rows by day and keeps the newest-first order', () => {
  const rows = [
    { id: 'a', createdAt: new Date(2026, 11, 17, 9).toISOString() },
    { id: 'b', createdAt: new Date(2026, 11, 17, 8).toISOString() },
    { id: 'c', createdAt: new Date(2026, 11, 16, 20).toISOString() },
  ];
  const g = groupByDay(rows, now);
  assert.deepEqual(g.map((x) => [x.title, x.data.map((r) => r.id)]), [['Today', ['a', 'b']], ['Yesterday', ['c']]]);
  assert.deepEqual(groupByDay([], now), []);
});
