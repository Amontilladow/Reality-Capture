import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRegisterError, optOutKey, pushStateKey, parseStoredState, mayAutoRegister, isNewTap } from './lifecycle';

const refused = (code: string) => ({ response: { status: 403, data: { error: { code } } } });

test('a refused registration is classified by the server code', () => {
  assert.equal(classifyRegisterError(refused('DEVICE_REVOKED_BY_ADMIN')), 'blocked');
  assert.equal(classifyRegisterError(refused('DEVICE_REMOVED')), 'removed');
});

test('network, server and session errors are never treated as a removal', () => {
  assert.equal(classifyRegisterError(new Error('Network Error')), 'other');
  assert.equal(classifyRegisterError({ response: { status: 500, data: {} } }), 'other');
  assert.equal(classifyRegisterError({ response: { status: 401, data: { error: { code: 'UNAUTHORIZED' } } } }), 'other');
  assert.equal(classifyRegisterError(null), 'other');
});

test('opt-out and removal state are kept per account', () => {
  assert.notEqual(optOutKey('a'), optOutKey('b'));
  assert.notEqual(pushStateKey('a'), pushStateKey('b'));
  assert.notEqual(optOutKey('a'), pushStateKey('a'));
});

test('stored state only accepts the two known values', () => {
  assert.equal(parseStoredState('removed'), 'removed');
  assert.equal(parseStoredState('blocked'), 'blocked');
  assert.equal(parseStoredState('anything'), null);
  assert.equal(parseStoredState(null), null);
});

test('automatic registration never re-enrols a removed, blocked or switched-off phone', () => {
  assert.equal(mayAutoRegister(false, null), true);
  assert.equal(mayAutoRegister(true, null), false);
  assert.equal(mayAutoRegister(false, 'removed'), false);
  assert.equal(mayAutoRegister(false, 'blocked'), false);
});

test('the same tap is processed once; a different one is new', () => {
  assert.equal(isNewTap(null, 'x'), true);
  assert.equal(isNewTap('x', 'x'), false);
  assert.equal(isNewTap('x', 'y'), true);
});
