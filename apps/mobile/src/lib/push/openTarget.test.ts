import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// openTarget / openNotificationTarget with a fake navigation ref: which screen a tapped notification
// opens, and that nothing happens before navigation is ready or for unsafe ids.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

let ready = true;
let dispatched: unknown[] = [];

const stubs: Record<string, unknown> = {
  '@react-navigation/native': { CommonActions: { navigate: (a: unknown) => ({ type: 'NAVIGATE', payload: a }) } },
  '../../navigation/ref': { navigationRef: { isReady: () => ready, dispatch: (a: unknown) => { dispatched.push(a); } } },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openTarget, openNotificationTarget } = require('./openTarget');

beforeEach(() => { ready = true; dispatched = []; });

test('does nothing until navigation is ready', () => {
  ready = false;
  assert.equal(openTarget({ kind: 'center' }), false);
  assert.equal(dispatched.length, 0);
});

test('opens the Notification Center, an issue screen or the in-app web page', () => {
  assert.equal(openTarget({ kind: 'center' }), true);
  assert.deepEqual(dispatched[0], { type: 'NAVIGATE', payload: { name: 'NotificationsTab', params: { screen: 'Notifications' } } });
  openTarget({ kind: 'issue', projectId: 'p1', issueId: 'i1' });
  assert.deepEqual(dispatched[1], {
    type: 'NAVIGATE',
    payload: { name: 'NotificationsTab', params: { screen: 'IssueDetail', params: { projectId: 'p1', issueId: 'i1' } } },
  });
  openTarget({ kind: 'web', path: '/projects/p1/rfis/r1' });
  assert.deepEqual(dispatched[2], {
    type: 'NAVIGATE',
    payload: { name: 'NotificationsTab', params: { screen: 'RecordWeb', params: { path: '/projects/p1/rfis/r1' } } },
  });
});

test('openNotificationTarget routes issues natively and ignores unsafe ids', () => {
  openNotificationTarget({ resourceType: 'issue', resourceId: 'i1', projectId: 'p1' });
  assert.equal((dispatched[0] as { payload: { params: { screen: string } } }).payload.params.screen, 'IssueDetail');
  openNotificationTarget({ resourceType: 'issue', resourceId: '../evil', projectId: 'p1' });
  assert.equal(dispatched.length, 1);
  openNotificationTarget({ resourceType: null, resourceId: null, projectId: null });
  assert.equal((dispatched[1] as { payload: { params: { screen: string } } }).payload.params.screen, 'Notifications');
});
