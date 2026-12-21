import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AxiosError } from 'axios';
import { classifyRecordError } from './recordErrors';

const withStatus = (status?: number) => {
  const e = new AxiosError('x');
  if (status) e.response = { status, data: {}, statusText: '', headers: {}, config: {} as never };
  return e;
};

test('classifies deleted, inaccessible, offline and other failures for the Issue screen', () => {
  assert.equal(classifyRecordError(withStatus(404)), 'not_found');
  assert.equal(classifyRecordError(withStatus(403)), 'no_access');
  assert.equal(classifyRecordError(withStatus(401)), 'no_access');
  assert.equal(classifyRecordError(withStatus()), 'offline');
  assert.equal(classifyRecordError(withStatus(500)), 'error');
  assert.equal(classifyRecordError(new Error('boom')), 'error');
});
