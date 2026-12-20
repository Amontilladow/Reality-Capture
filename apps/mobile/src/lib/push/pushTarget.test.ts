import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePushData, resolveTarget, targetFromPushData, webUrl } from './pushTarget';

test('an issue push opens the native Issue Details screen for that exact issue', () => {
  const { target } = targetFromPushData({ notificationId: 'n1', resourceType: 'issue', resourceId: 'i1', projectId: 'p1' });
  assert.deepEqual(target, { kind: 'issue', projectId: 'p1', issueId: 'i1' });
});

test('an issue push without a project cannot name an issue, so it never guesses', () => {
  assert.deepEqual(targetFromPushData({ resourceType: 'issue', resourceId: 'i1' }).target, { kind: 'center' });
});

test('RFI, drawing, task and meeting pushes resolve through the shared route map', () => {
  assert.deepEqual(resolveTarget({ resourceType: 'rfi', resourceId: 'r1', projectId: 'p1' }), { kind: 'web', path: '/projects/p1/rfis/r1' });
  assert.deepEqual(resolveTarget({ resourceType: 'site_drawing', resourceId: 'd1', projectId: 'p1' }), { kind: 'web', path: '/projects/p1/site-drawings?drawing=d1' });
  assert.deepEqual(resolveTarget({ resourceType: 'user_task', resourceId: 't1', projectId: null }), { kind: 'web', path: '/projects/my-tasks?task=t1' });
  assert.deepEqual(resolveTarget({ resourceType: 'meeting', resourceId: 'm1', projectId: null }), { kind: 'center' });
});

test('a push with no record, or an unknown record type, opens the Notification Center, never a blank page', () => {
  assert.deepEqual(targetFromPushData({ notificationId: 'n1' }).target, { kind: 'center' });
  assert.deepEqual(targetFromPushData({ resourceType: 'mystery', resourceId: 'x', projectId: 'p' }).target, { kind: 'center' });
  assert.deepEqual(targetFromPushData(undefined).target, { kind: 'center' });
  assert.deepEqual(targetFromPushData('garbage').target, { kind: 'center' });
});

test('ids from outside the app can never inject path or query text', () => {
  assert.deepEqual(targetFromPushData({ resourceType: 'issue', resourceId: 'i1&x=1', projectId: 'p1' }).target, { kind: 'center' });
  assert.deepEqual(targetFromPushData({ resourceType: 'issue', resourceId: 'i1', projectId: '../admin' }).target, { kind: 'center' });
});

test('non-string and oversized fields are dropped', () => {
  const d = parsePushData({ notificationId: 5, resourceType: 'x'.repeat(500), resourceId: '  ', projectId: ['p'] });
  assert.deepEqual(d, { notificationId: null, resourceType: null, resourceId: null, projectId: null });
});

test('webUrl joins the base and path with exactly one slash', () => {
  assert.equal(webUrl('https://m4os.com/', '/projects/p1/rfis/r1'), 'https://m4os.com/projects/p1/rfis/r1');
  assert.equal(webUrl('https://m4os.com', 'a'), 'https://m4os.com/a');
});
