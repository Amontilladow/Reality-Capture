import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Phase 2 (session invalidation, project access): the mobile client must refresh once on the API's new
// 401 TOKEN_STALE, and must not refresh or sign the user out on 403 PROJECT_ACCESS_DENIED. The real
// src/lib/api.ts is loaded; only the native modules it imports (react-native, expo-*) are replaced with
// inert stubs, and a fake axios adapter plays the server. No network.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');
const secure = new Map<string, string>();
const stubs: Record<string, unknown> = {
  'react-native': { Platform: { OS: 'ios' } },
  'expo-constants': { default: { expoConfig: { extra: { developmentApiBaseUrl: 'http://localhost:3000/api/v1' } } } },
  'expo-secure-store': {
    getItemAsync: async (k: string) => secure.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => { secure.set(k, v); },
    deleteItemAsync: async (k: string) => { secure.delete(k); },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};
(globalThis as Record<string, unknown>).__DEV__ = true;
process.env.EXPO_PUBLIC_APP_ENV = 'development';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const axios = require('axios');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { http } = require('./api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useAuthStore } = require('../store/auth.store');

type Reply = { status: number; data: unknown };
let calls: Array<{ url: string; auth?: string }> = [];
let route: (auth: string | undefined) => Reply;
let refresh: () => Reply;

const adapter = async (config: { url?: string; headers?: Record<string, string> }) => {
  const url = String(config.url); const auth = config.headers?.Authorization;
  calls.push({ url, auth });
  const reply = url.includes('/auth/refresh') ? refresh() : route(auth);
  const response = { data: reply.data, status: reply.status, statusText: '', headers: {}, config, request: {} };
  if (reply.status >= 400) throw new axios.AxiosError('failed', String(reply.status), config, {}, response);
  return response;
};
const refreshes = () => calls.filter((c) => c.url.includes('/auth/refresh')).length;

beforeEach(async () => {
  calls = []; secure.clear();
  http.defaults.adapter = adapter; axios.defaults.adapter = adapter;
  await useAuthStore.getState().setTokens('old-token', 'refresh-1');
  refresh = () => ({ status: 200, data: { data: { accessToken: 'new-token', refreshToken: 'refresh-2', expiresIn: 900 } } });
});

test('401 TOKEN_STALE: one refresh, retried with the new token, caller sees success', async () => {
  route = (auth) => auth === 'Bearer new-token' ? { status: 200, data: { data: [] } } : { status: 401, data: { error: { code: 'TOKEN_STALE' } } };
  const res = await http.get('/projects/p1/issues');
  assert.equal(res.status, 200);
  assert.equal(refreshes(), 1);
  assert.equal(useAuthStore.getState().accessToken, 'new-token');
});

test('concurrent 401s share one refresh', async () => {
  route = (auth) => auth === 'Bearer new-token' ? { status: 200, data: { data: [] } } : { status: 401, data: {} };
  await Promise.all([http.get('/a'), http.get('/b'), http.get('/c')]);
  assert.equal(refreshes(), 1);
});

test('refresh refused (deactivated): original 401 reaches the caller', async () => {
  route = () => ({ status: 401, data: { error: { code: 'TOKEN_STALE' } } });
  refresh = () => ({ status: 401, data: {} });
  await assert.rejects(() => http.get('/projects/p1/issues'), (e: { response?: { status: number } }) => e.response?.status === 401);
});

test('persistent 401 after refresh is not retried again', async () => {
  route = () => ({ status: 401, data: {} });
  await assert.rejects(() => http.get('/projects/p1/issues'));
  assert.equal(refreshes(), 1);
  assert.equal(calls.filter((c) => c.url.includes('/issues')).length, 2);
});

test('403 PROJECT_ACCESS_DENIED: no refresh, tokens kept, error surfaced', async () => {
  route = () => ({ status: 403, data: { error: { code: 'PROJECT_ACCESS_DENIED' } } });
  await assert.rejects(() => http.get('/projects/p1/issues'), (e: { response?: { status: number } }) => e.response?.status === 403);
  assert.equal(refreshes(), 0);
  assert.equal(useAuthStore.getState().accessToken, 'old-token');
});

test('400 INVALID_PROJECT_ID: no refresh', async () => {
  route = () => ({ status: 400, data: { error: { code: 'INVALID_PROJECT_ID' } } });
  await assert.rejects(() => http.get('/projects/x/issues'));
  assert.equal(refreshes(), 0);
});

test('refresh refused with 401: the session is cleared', async () => {
  route = () => ({ status: 401, data: { error: { code: 'TOKEN_STALE' } } });
  refresh = () => ({ status: 401, data: {} });
  await assert.rejects(() => http.get('/projects/p1/issues'));
  assert.equal(useAuthStore.getState().refreshToken, null);
});

test('refresh fails on a 5xx (server or connectivity trouble): the session is kept', async () => {
  route = () => ({ status: 401, data: { error: { code: 'TOKEN_STALE' } } });
  refresh = () => ({ status: 503, data: {} });
  await assert.rejects(() => http.get('/projects/p1/issues'));
  assert.equal(useAuthStore.getState().refreshToken, 'refresh-1');
  assert.equal(useAuthStore.getState().accessToken, 'old-token');
});
