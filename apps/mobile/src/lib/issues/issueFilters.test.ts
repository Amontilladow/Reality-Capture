import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOverdue, issueListParams } from './issueFilters';

test('each filter maps to the existing issues API query', () => {
  assert.deepEqual(issueListParams('mine', 1), { page: 1, perPage: 20, myIssues: true });
  assert.deepEqual(issueListParams('open', 2, 10), { page: 2, perPage: 10, status: 'open' });
  assert.deepEqual(issueListParams('overdue', 1), { page: 1, perPage: 20, overdue: true });
  assert.deepEqual(issueListParams('all', 3), { page: 3, perPage: 20 });
});

test('overdue ignores finished issues and missing deadlines', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  assert.equal(isOverdue('2026-12-17T12:00:00Z', 'open', now), true);
  assert.equal(isOverdue('2026-12-19T12:00:00Z', 'open', now), false);
  assert.equal(isOverdue('2026-12-17T12:00:00Z', 'closed', now), false);
  assert.equal(isOverdue(undefined, 'open', now), false);
  assert.equal(isOverdue('not a date', 'open', now), false);
});
