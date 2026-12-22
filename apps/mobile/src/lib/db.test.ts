import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { QueuedCapture } from './db';

// The real src/lib/db.ts is loaded against a real, in-memory SQLite database: expo-sqlite (native) is
// replaced with a thin adapter over Node's built-in node:sqlite, so every query db.ts writes actually runs.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite');

const raw = new DatabaseSync(':memory:');
const stubs: Record<string, unknown> = {
  'expo-sqlite': {
    openDatabaseSync: () => ({
      execSync: (sql: string) => raw.exec(sql),
      runSync: (sql: string, params: unknown[] = []) => raw.prepare(sql).run(...params),
      getAllSync: (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...params),
      getFirstSync: (sql: string, params: unknown[] = []) => raw.prepare(sql).get(...params) ?? null,
    }),
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const db = require('./db') as typeof import('./db');

function capture(id: string, overrides: Partial<QueuedCapture> = {}): QueuedCapture {
  return {
    id,
    projectId: 'p1',
    locationId: 'loc1',
    captureType: 'photo_360',
    phase: 'structure',
    title: 'Level 3 slab',
    description: null,
    localFileUri: `file:///docs/${id}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    gpsLat: 24.5,
    gpsLng: 54.4,
    gpsAccuracyM: 3,
    compassHeadingDeg: 90,
    capturedAt: '2026-12-01T08:00:00.000Z',
    status: 'pending',
    attempts: 0,
    lastError: null,
    remoteCaptureId: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

db.initDatabase();

beforeEach(() => {
  raw.exec('DELETE FROM queued_captures');
});

test('initDatabase is idempotent and creates the queue table', () => {
  db.initDatabase();
  const cols = raw.prepare('PRAGMA table_info(queued_captures)').all().map((c: { name: string }) => c.name);
  assert.ok(cols.includes('remote_capture_id'));
  assert.ok(cols.includes('compass_heading_deg'));
});

test('an inserted capture reads back with every field mapped to camelCase', () => {
  const item = capture('c1');
  db.insertQueuedCapture(item);
  assert.deepEqual(db.getQueuedCapture('c1'), item);
});

test('getQueuedCapture returns null for an unknown id', () => {
  assert.equal(db.getQueuedCapture('missing'), null);
});

test('a stored phase that is no longer a project phase is dropped to null', () => {
  db.insertQueuedCapture(capture('c1', { phase: 'retired_phase' as QueuedCapture['phase'] }));
  db.insertQueuedCapture(capture('c2', { phase: null }));
  assert.equal(db.getQueuedCapture('c1')!.phase, null);
  assert.equal(db.getQueuedCapture('c2')!.phase, null);
});

test('listQueuedCaptures orders newest first and filters by status', () => {
  db.insertQueuedCapture(capture('old', { createdAt: '2026-12-01T00:00:00.000Z' }));
  db.insertQueuedCapture(capture('new', { createdAt: '2026-12-03T00:00:00.000Z', status: 'failed' }));
  db.insertQueuedCapture(capture('mid', { createdAt: '2026-12-02T00:00:00.000Z' }));
  assert.deepEqual(db.listQueuedCaptures().map((c) => c.id), ['new', 'mid', 'old']);
  assert.deepEqual(db.listQueuedCaptures('pending').map((c) => c.id), ['mid', 'old']);
  assert.deepEqual(db.listQueuedCaptures('failed').map((c) => c.id), ['new']);
  assert.deepEqual(db.listQueuedCaptures('uploaded'), []);
});

test('updateQueueStatus with incrementAttempts bumps attempts and records the error', () => {
  db.insertQueuedCapture(capture('c1'));
  db.updateQueueStatus('c1', 'failed', { lastError: 'HTTP 500', incrementAttempts: true });
  db.updateQueueStatus('c1', 'failed', { lastError: 'HTTP 502', incrementAttempts: true });
  const row = db.getQueuedCapture('c1')!;
  assert.equal(row.status, 'failed');
  assert.equal(row.attempts, 2);
  assert.equal(row.lastError, 'HTTP 502');
  assert.notEqual(row.updatedAt, '2026-12-01T08:00:00.000Z');
});

test('updateQueueStatus keeps an existing remote id unless a new one is given, and clears the error', () => {
  db.insertQueuedCapture(capture('c1', { lastError: 'old error' }));
  db.updateQueueStatus('c1', 'uploaded', { remoteCaptureId: 'srv-1' });
  let row = db.getQueuedCapture('c1')!;
  assert.equal(row.remoteCaptureId, 'srv-1');
  assert.equal(row.lastError, null);
  assert.equal(row.attempts, 0);

  db.updateQueueStatus('c1', 'uploading');
  row = db.getQueuedCapture('c1')!;
  assert.equal(row.status, 'uploading');
  assert.equal(row.remoteCaptureId, 'srv-1');
});

test('deleteQueuedCapture removes only that row', () => {
  db.insertQueuedCapture(capture('c1'));
  db.insertQueuedCapture(capture('c2'));
  db.deleteQueuedCapture('c1');
  assert.equal(db.getQueuedCapture('c1'), null);
  assert.ok(db.getQueuedCapture('c2'));
});

test('countByStatus fills every status, zero when absent', () => {
  assert.deepEqual(db.countByStatus(), { pending: 0, uploading: 0, uploaded: 0, failed: 0 });
  db.insertQueuedCapture(capture('a'));
  db.insertQueuedCapture(capture('b'));
  db.insertQueuedCapture(capture('c', { status: 'failed' }));
  assert.deepEqual(db.countByStatus(), { pending: 2, uploading: 0, uploaded: 0, failed: 1 });
});
