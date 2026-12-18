import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultDeadline, emptyDraft, toCreateBody, validateDraft } from './issueDraft';

const now = new Date(2026, 11, 18, 9, 0, 0);

test('default deadline depends on priority and crosses month ends', () => {
  assert.equal(defaultDeadline(now, 'critical'), '2026-12-19');
  assert.equal(defaultDeadline(now, 'high'), '2026-12-21');
  assert.equal(defaultDeadline(now, 'medium'), '2026-12-25');
  assert.equal(defaultDeadline(now, 'low'), '2027-01-01');
});

test('a fresh draft is incomplete only because of the title', () => {
  const d = emptyDraft(now);
  assert.deepEqual(Object.keys(validateDraft(d, '2026-12-18')), ['title']);
  assert.deepEqual(validateDraft({ ...d, title: ' Crack in slab ' }, '2026-12-18'), {});
});

test('rejects short titles, bad dates and past deadlines', () => {
  const d = { ...emptyDraft(now), title: 'ab' };
  assert.ok(validateDraft(d, '2026-12-18').title);
  assert.ok(validateDraft({ ...d, title: 'abc', deadline: '18/12/2026' }, '2026-12-18').deadline);
  assert.ok(validateDraft({ ...d, title: 'abc', deadline: '2026-13-40' }, '2026-12-18').deadline);
  assert.ok(validateDraft({ ...d, title: 'abc', deadline: '2026-12-17' }, '2026-12-18').deadline);
  assert.deepEqual(validateDraft({ ...d, title: 'abc', deadline: '2026-12-18' }, '2026-12-18'), {});
  assert.ok(validateDraft({ ...d, title: 'x'.repeat(501) }, '2026-12-18').title);
});

test('request body is trimmed, omits an empty description and fixes the deadline to midday UTC', () => {
  const body = toCreateBody({ ...emptyDraft(now), title: '  Leaking joint  ', description: '   ', deadline: '2026-12-25' });
  assert.equal(body.title, 'Leaking joint');
  assert.equal('description' in body, false);
  assert.equal(body.deadline, '2026-12-25T12:00:00.000Z');
  assert.equal(toCreateBody({ ...emptyDraft(now), title: 'abc', description: ' see photo ' }).description, 'see photo');
});
