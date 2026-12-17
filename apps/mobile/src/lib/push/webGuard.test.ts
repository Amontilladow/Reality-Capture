import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInternalUrl, isSafeRecordPath } from './webGuard';

test('only pages of the M4OS site load inside the app', () => {
  assert.equal(isInternalUrl('https://m4os.com/projects/p1/rfis/r1', 'https://m4os.com'), true);
  assert.equal(isInternalUrl('https://evil.example/x', 'https://m4os.com'), false);
  assert.equal(isInternalUrl('https://m4os.com.evil.example/', 'https://m4os.com'), false);
  assert.equal(isInternalUrl('http://m4os.com/', 'https://m4os.com'), false);
  assert.equal(isInternalUrl('not a url', 'https://m4os.com'), false);
});

test('a record path must be a plain site path', () => {
  assert.equal(isSafeRecordPath('/projects/p1/rfis/r1'), true);
  assert.equal(isSafeRecordPath('/projects/my-tasks?task=t1'), true);
  assert.equal(isSafeRecordPath('//evil.example'), false);
  assert.equal(isSafeRecordPath('https://evil.example'), false);
  assert.equal(isSafeRecordPath('/a/../b'), false);
  assert.equal(isSafeRecordPath('/a b'), false);
});
