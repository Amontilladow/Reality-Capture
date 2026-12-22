import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type * as CapturesApi from './captures.api';

// The real src/lib/captures.api.ts is loaded; its HTTP helpers (./api) and expo-file-system are replaced
// with recorders, so the URLs, payloads and the upload-then-sync sequence can be checked offline.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

type Call = { method: string; url: string; body?: unknown; config?: unknown };
let calls: Call[] = [];
let uploads: Array<{ url: string; uri: string; opts: { httpMethod: string; uploadType: number; headers: Record<string, string> } }> = [];
let uploadStatus = 200;
let syncResults: unknown[] = [];

const stubs: Record<string, unknown> = {
  './api': {
    apiGet: async (url: string, config?: unknown) => { calls.push({ method: 'get', url, config }); return { ok: true, url }; },
    apiGetWithMeta: async (url: string, config?: unknown) => { calls.push({ method: 'getWithMeta', url, config }); return { data: [], meta: { total: 0 } }; },
    apiPost: async (url: string, body?: unknown) => {
      calls.push({ method: 'post', url, body });
      if (url.endsWith('/upload-url')) return { uploadUrl: 'https://s3.example/put?sig=1', storageKey: 'c1/captures/p1/key.jpg' };
      if (url.startsWith('/captures/sync')) return { results: syncResults };
      return { id: 'cap-1' };
    },
  },
  'expo-file-system': {
    FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
    uploadAsync: async (url: string, uri: string, opts: Call['body']) => {
      uploads.push({ url, uri, opts: opts as never });
      return { status: uploadStatus, body: '' };
    },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const api = require('./captures.api') as typeof CapturesApi;

beforeEach(() => {
  calls = []; uploads = []; uploadStatus = 200;
  syncResults = [{ status: 'created', captureId: 'srv-9' }];
});

test('read endpoints build project-scoped URLs', async () => {
  await api.listCaptures('p1', { page: 2, perPage: 10, locationId: 'loc1' });
  await api.getViewerData('p1', 'loc1');
  await api.getCapture('p1', 'cap1');
  assert.deepEqual(calls, [
    { method: 'getWithMeta', url: '/projects/p1/captures', config: { params: { page: 2, perPage: 10, locationId: 'loc1' } } },
    { method: 'get', url: '/projects/p1/captures/viewer/loc1', config: undefined },
    { method: 'get', url: '/projects/p1/captures/cap1', config: undefined },
  ]);
});

test('getUploadUrl and registerCapture post to the capture endpoints', async () => {
  const payload = { filename: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 5, captureType: 'photo_360' } as never;
  await api.getUploadUrl('p1', payload);
  await api.registerCapture('p1', { storageKey: 'k' } as never);
  assert.equal(calls[0].url, '/projects/p1/captures/upload-url');
  assert.equal(calls[0].body, payload);
  assert.equal(calls[1].url, '/projects/p1/captures');
});

const meta = {
  idempotencyKey: 'queue-uuid-1',
  captureType: 'photo_360' as const,
  locationId: null,
  phase: 'structure' as const,
  title: 'Slab',
  description: null,
  capturedAt: '2026-12-01T08:00:00.000Z',
  gpsLat: 24.5,
  gpsLng: null,
  gpsAccuracyM: undefined,
  compassHeadingDeg: 0,
};

test('uploadLocalFile gets a URL, PUTs the file, then syncs with the idempotency key', async () => {
  const res = await api.uploadLocalFile('p1', 'file:///docs/queue/pano-1.jpg', 'image/jpeg', 2048, meta);
  assert.deepEqual(res, { captureId: 'srv-9' });

  assert.equal(calls[0].url, '/projects/p1/captures/upload-url');
  assert.deepEqual(calls[0].body, { filename: 'pano-1.jpg', mimeType: 'image/jpeg', sizeBytes: 2048, captureType: 'photo_360', locationId: undefined });

  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].url, 'https://s3.example/put?sig=1');
  assert.equal(uploads[0].uri, 'file:///docs/queue/pano-1.jpg');
  assert.deepEqual(uploads[0].opts, { httpMethod: 'PUT', uploadType: 0, headers: { 'Content-Type': 'image/jpeg' } });

  assert.equal(calls[1].url, '/captures/sync?projectId=p1');
  assert.deepEqual(calls[1].body, {
    captures: [{
      idempotencyKey: 'queue-uuid-1',
      storageKey: 'c1/captures/p1/key.jpg',
      originalSizeBytes: 2048,
      originalMimeType: 'image/jpeg',
      captureType: 'photo_360',
      capturedAt: '2026-12-01T08:00:00.000Z',
      locationId: undefined,
      phase: 'structure',
      title: 'Slab',
      description: undefined,
      gpsLat: 24.5,
      gpsLng: undefined,
      gpsAccuracyM: undefined,
      compassHeadingDeg: 0,
    }],
  });
});

test('a failed storage PUT throws and never registers the capture', async () => {
  uploadStatus = 403;
  await assert.rejects(() => api.uploadLocalFile('p1', 'file:///x/a.jpg', 'image/jpeg', 1, meta), /Storage upload failed \(HTTP 403\)/);
  assert.equal(calls.filter((c) => c.url.startsWith('/captures/sync')).length, 0);
});

test('a sync result marked failed surfaces the server error', async () => {
  syncResults = [{ status: 'failed', error: 'Storage object not found' }];
  await assert.rejects(() => api.uploadLocalFile('p1', 'file:///x/a.jpg', 'image/jpeg', 1, meta), /Storage object not found/);
});

test('an empty or id-less sync result throws a generic error', async () => {
  syncResults = [];
  await assert.rejects(() => api.uploadLocalFile('p1', 'file:///x/a.jpg', 'image/jpeg', 1, meta), /Capture sync failed\./);
  syncResults = [{ status: 'created' }];
  await assert.rejects(() => api.uploadLocalFile('p1', 'file:///x/a.jpg', 'image/jpeg', 1, meta), /Capture sync failed\./);
});
