import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// enqueueCapture against fakes. The real src/lib/queue.ts is loaded; expo-file-system, expo-crypto, the
// SQLite queue, GPS and the sync engine are replaced with recorders, so the durable-copy-then-queue order
// and the shape of the queued row can be checked offline.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

let dirExists = false;
let fsCalls: string[] = [];
let inserted: Array<Record<string, unknown>> = [];
let processCalls = 0;
let processFails = false;
let copiedSize: number | undefined = 1234;

const stubs: Record<string, unknown> = {
  'expo-file-system': {
    documentDirectory: 'file:///docs/',
    getInfoAsync: async (uri: string) => {
      fsCalls.push(`info:${uri}`);
      if (uri.endsWith('engineeringos-captures/')) return { exists: dirExists };
      return copiedSize === undefined ? { exists: false } : { exists: true, size: copiedSize };
    },
    makeDirectoryAsync: async (uri: string, opts: { intermediates: boolean }) => { fsCalls.push(`mkdir:${uri}:${opts.intermediates}`); },
    copyAsync: async ({ from, to }: { from: string; to: string }) => { fsCalls.push(`copy:${from}->${to}`); },
  },
  'expo-crypto': { randomUUID: () => 'uuid-1' },
  './db': { insertQueuedCapture: (item: Record<string, unknown>) => { inserted.push(item); } },
  './location': { getCurrentGpsTag: async () => ({ gpsLat: 24.5, gpsLng: 54.4, gpsAccuracyM: 3, compassHeadingDeg: 90 }) },
  './sync': {
    processQueue: () => {
      processCalls += 1;
      return processFails ? Promise.reject(new Error('offline')) : Promise.resolve({ succeeded: 1 });
    },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { enqueueCapture } = require('./queue');

const params = {
  sourceUri: 'file:///cache/IMG_01.HEIC?x=1',
  projectId: 'p1',
  locationId: 'loc-1',
  captureType: 'photo',
  phase: null,
  title: 'Level 2 slab',
  description: null,
  mimeType: 'image/heic',
};

beforeEach(() => {
  dirExists = false; fsCalls = []; inserted = []; processCalls = 0; processFails = false; copiedSize = 1234;
});

test('creates the captures folder once, copies the file in and queues a pending row', async () => {
  const item = await enqueueCapture(params);
  assert.equal(fsCalls[1], 'mkdir:file:///docs/engineeringos-captures/:true');
  assert.equal(fsCalls[2], 'copy:file:///cache/IMG_01.HEIC?x=1->file:///docs/engineeringos-captures/uuid-1.HEIC');
  assert.equal(item.id, 'uuid-1');
  assert.equal(item.localFileUri, 'file:///docs/engineeringos-captures/uuid-1.HEIC');
  assert.equal(item.status, 'pending');
  assert.equal(item.attempts, 0);
  assert.equal(item.sizeBytes, 1234);
  assert.equal(item.gpsLat, 24.5);
  assert.equal(item.compassHeadingDeg, 90);
  assert.equal(item.title, 'Level 2 slab');
  assert.equal(item.remoteCaptureId, null);
  assert.deepEqual(inserted, [item]);
  assert.equal(processCalls, 1);
});

test('skips mkdir when the folder exists and records size 0 when the copy cannot be read', async () => {
  dirExists = true;
  copiedSize = undefined;
  const item = await enqueueCapture({ ...params, sourceUri: 'file:///cache/clip.mp4' });
  assert.ok(!fsCalls.some((c) => c.startsWith('mkdir')));
  assert.ok(item.localFileUri.endsWith('uuid-1.mp4'));
  assert.equal(item.sizeBytes, 0);
});

test('a failing immediate sync attempt does not fail the capture', async () => {
  processFails = true;
  const item = await enqueueCapture(params);
  assert.equal(item.status, 'pending');
  assert.equal(inserted.length, 1);
  await new Promise((r) => setImmediate(r));
});
