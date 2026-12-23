import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// The real src/lib/projects.api.ts and auth.api.ts are loaded; their HTTP helpers (./api) are replaced
// with a recorder so URLs and payloads can be checked offline.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

let calls: Array<{ method: string; url: string; arg?: unknown }> = [];
const stubs: Record<string, unknown> = {
  './api': {
    apiGet: async (url: string) => { calls.push({ method: 'get', url }); return { url }; },
    apiGetWithMeta: async (url: string, config?: unknown) => { calls.push({ method: 'getWithMeta', url, arg: config }); return { data: [] }; },
    apiPost: async (url: string, body?: unknown) => { calls.push({ method: 'post', url, arg: body }); return { ok: true }; },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const projects = require('./projects.api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const auth = require('./auth.api');

beforeEach(() => { calls = []; });

test('projects.api lists projects with paging and reads a project and its hierarchy', async () => {
  await projects.listProjects({ page: 2, perPage: 20 });
  await projects.getProject('p1');
  await projects.getHierarchy('p1');
  assert.deepEqual(calls, [
    { method: 'getWithMeta', url: '/projects', arg: { params: { page: 2, perPage: 20 } } },
    { method: 'get', url: '/projects/p1' },
    { method: 'get', url: '/projects/p1/hierarchy' },
  ]);
});

test('auth.api posts login and logout bodies and reads the current user', async () => {
  await auth.login('moe@example.com', 'pw');
  await auth.logout('refresh-1');
  await auth.fetchMe();
  assert.deepEqual(calls, [
    { method: 'post', url: '/auth/login', arg: { email: 'moe@example.com', password: 'pw' } },
    { method: 'post', url: '/auth/logout', arg: { refreshToken: 'refresh-1' } },
    { method: 'get', url: '/auth/me' },
  ]);
});
