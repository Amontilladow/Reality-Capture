import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// processQueue against an in-memory queue. The real src/lib/sync.ts is loaded; its native and I/O
// dependencies (expo-*, NetInfo, the SQLite queue, the upload API, the auth store) are replaced with
// small fakes so the loop's own rules can be checked: one run at a time, and rows an interrupted run
// left in 'uploading' are retried rather than stranded.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

type Row = { id: string; status: string; attempts: number; localFileUri: string; projectId: string; mimeType: string; sizeBytes: number; captureType: string; capturedAt: string };
let rows: Row[] = [];
let uploads: string[] = [];
let uploadDelay: Promise<void> = Promise.resolve();

const stubs: Record<string, unknown> = {
  'expo-task-manager': { defineTask: () => {} },
  'expo-background-fetch': { BackgroundFetchResult: { NewData: 1, NoData: 2, Failed: 3 } },
  '@react-native-community/netinfo': { __esModule: true, default: { fetch: async () => ({ isConnected: true, isInternetReachable: true }) } },
  'expo-file-system': { getInfoAsync: async () => ({ exists: true }), deleteAsync: async () => {} },
  './config': { SYNC_TASK_NAME: 'sync', MAX_UPLOAD_RETRIES: 5 },
  './db': {
    listQueuedCaptures: (status: string) => rows.filter((r) => r.status === status),
    updateQueueStatus: (id: string, status: string, opts?: { incrementAttempts?: boolean }) => {
      const r = rows.find((x) => x.id === id)!;
      r.status = status;
      if (opts?.incrementAttempts) r.attempts += 1;
    },
    deleteQueuedCapture: () => {},
  },
  './captures.api': {
    uploadLocalFile: async (_p: string, _u: string, _m: string, _s: number, opts: { idempotencyKey: string }) => {
      await uploadDelay;
      uploads.push(opts.idempotencyKey);
      return { captureId: `cap-${opts.idempotencyKey}` };
    },
  },
  '../store/auth.store': { useAuthStore: { getState: () => ({ accessToken: 'token' }) } },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { processQueue } = require('./sync');

const row = (id: string, status: string): Row => ({
  id, status, attempts: 0, localFileUri: `file:///${id}.jpg`, projectId: 'p1', mimeType: 'image/jpeg', sizeBytes: 10, captureType: 'photo', capturedAt: '2026-01-01T00:00:00Z',
});

beforeEach(() => {
  rows = []; uploads = []; uploadDelay = Promise.resolve();
});

test('a row an interrupted run left in uploading is retried, not stranded', async () => {
  rows = [row('stuck', 'uploading'), row('new', 'pending')];
  const result = await processQueue();
  assert.deepEqual(uploads.sort(), ['new', 'stuck']);
  assert.equal(result.succeeded, 2);
  assert.ok(rows.every((r) => r.status === 'uploaded'));
});

test('concurrent callers do not start a second loop over the same rows', async () => {
  rows = [row('a', 'pending'), row('b', 'pending')];
  let release!: () => void;
  uploadDelay = new Promise((r) => { release = r; });
  const first = processQueue();
  const second = await processQueue();
  release();
  await first;
  assert.equal(second.processed, 0);
  assert.deepEqual(uploads.sort(), ['a', 'b']);
});
