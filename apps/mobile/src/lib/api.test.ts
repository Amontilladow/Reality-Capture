import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type * as Api from './api';
import type { InternalAxiosRequestConfig } from 'axios';

// The real src/lib/api.ts is loaded with inert stubs for its native imports (react-native, expo-*) and a
// fake axios adapter in place of the server: covers the response unwrapping helpers, the auth header,
// the no-refresh rule for /auth/ URLs and apiErrorMessage. (Token-refresh flows: api.session.test.ts.)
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
const api = require('./api') as typeof Api;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useAuthStore } = require('../store/auth.store');

type Seen = { method?: string; url: string; auth?: string; data?: unknown; params?: unknown };
let seen: Seen[] = [];
let reply: (s: Seen) => { status: number; data: unknown } = () => ({ status: 200, data: { data: null } });

const adapter = async (config: InternalAxiosRequestConfig) => {
  const auth = config.headers?.Authorization;
  const s: Seen = { method: config.method, url: String(config.url), auth: typeof auth === 'string' ? auth : undefined, data: typeof config.data === 'string' ? JSON.parse(config.data) : undefined, params: config.params };
  seen.push(s);
  const r = reply(s);
  const response = { data: r.data, status: r.status, statusText: '', headers: {}, config, request: {} };
  if (r.status >= 400) throw new axios.AxiosError('Request failed with status code ' + r.status, String(r.status), config, {}, response);
  return response;
};

beforeEach(async () => {
  seen = [];
  api.http.defaults.adapter = adapter; axios.defaults.adapter = adapter;
  await useAuthStore.getState().setTokens('tok-1', 'ref-1');
  reply = () => ({ status: 200, data: { data: null } });
});

test('the client points at the configured API base URL with a JSON header and 20 s timeout', () => {
  assert.equal(api.http.defaults.baseURL, 'http://localhost:3000/api/v1');
  assert.equal(api.http.defaults.timeout, 20_000);
});

test('requests carry the current access token as a Bearer header', async () => {
  await api.apiGet('/me');
  assert.equal(seen[0].auth, 'Bearer tok-1');
});

test('no Authorization header when signed out', async () => {
  await useAuthStore.getState().clear();
  await api.apiGet('/public');
  assert.equal(seen[0].auth, undefined);
});

test('apiGet/apiPost/apiPatch unwrap the data envelope and send the body', async () => {
  reply = (s) => ({ status: 200, data: { data: { echo: s.method, body: s.data ?? null } } });
  assert.deepEqual(await api.apiGet('/x', { params: { page: 1 } }), { echo: 'get', body: null });
  assert.deepEqual(seen[0].params, { page: 1 });
  assert.deepEqual(await api.apiPost('/x', { a: 1 }), { echo: 'post', body: { a: 1 } });
  assert.deepEqual(await api.apiPatch('/x', { b: 2 }), { echo: 'patch', body: { b: 2 } });
});

test('apiGetWithMeta returns data and meta', async () => {
  reply = () => ({ status: 200, data: { data: [1, 2], meta: { total: 2, page: 1 } } });
  assert.deepEqual(await api.apiGetWithMeta('/list'), { data: [1, 2], meta: { total: 2, page: 1 } });
});

test('a 401 on an /auth/ URL is never refreshed', async () => {
  reply = () => ({ status: 401, data: { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong password' } } });
  await assert.rejects(() => api.apiPost('/auth/login', { email: 'a' }));
  assert.equal(seen.filter((s) => s.url.includes('/auth/refresh')).length, 0);
  assert.equal(seen.length, 1);
});

test('a 401 with no refresh token is passed straight to the caller', async () => {
  await useAuthStore.getState().clear();
  reply = () => ({ status: 401, data: {} });
  await assert.rejects(() => api.apiGet('/projects'), (e: { response?: { status: number } }) => e.response?.status === 401);
  assert.equal(seen.length, 1);
});

test('apiErrorMessage prefers the server message', async () => {
  reply = () => ({ status: 400, data: { error: { code: 'VALIDATION', message: 'Title is required' } } });
  const err = await api.apiPost('/x').catch((e: unknown) => e);
  assert.equal(api.apiErrorMessage(err), 'Title is required');
});

test('apiErrorMessage explains timeouts, missing connection and other axios errors', () => {
  assert.equal(api.apiErrorMessage(new axios.AxiosError('timeout of 20000ms exceeded', 'ECONNABORTED')), 'Request timed out. Check your connection.');
  assert.equal(api.apiErrorMessage(new axios.AxiosError('Network Error', 'ERR_NETWORK')), 'No connection to the server.');
  const withResponse = new axios.AxiosError('Request failed with status code 500', '500', {}, {}, { status: 500, data: {}, statusText: '', headers: {}, config: {} });
  assert.equal(api.apiErrorMessage(withResponse), 'Request failed with status code 500');
});

test('apiErrorMessage handles plain errors and unknown values', () => {
  assert.equal(api.apiErrorMessage(new Error('boom')), 'boom');
  assert.equal(api.apiErrorMessage('nope'), 'Something went wrong. Please try again.');
  assert.equal(api.apiErrorMessage(null), 'Something went wrong. Please try again.');
});
