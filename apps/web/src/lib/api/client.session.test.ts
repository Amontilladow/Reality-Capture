import { describe, it, expect, beforeEach } from 'vitest';
import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { http } from './client';
import { useAuthStore } from '../../store/auth.store';

// Phase 2 (session invalidation, project access): the API answers 401 TOKEN_STALE to an access token that
// predates a role change or deactivation, and 403 PROJECT_ACCESS_DENIED / 400 INVALID_PROJECT_ID on
// project routes. A fake adapter plays the server; no network is used.
type Reply = { status: number; data: unknown };
let calls: Array<{ url: string; auth?: string }> = [];
let issuesReply: (auth: string | undefined, n: number) => Reply;
let refreshReply: () => Reply;
let issuesCount = 0;

const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const url = String(config.url);
  const auth = (config.headers as unknown as Record<string, string | undefined>)?.Authorization;
  calls.push({ url, auth });
  const reply = url.includes('/auth/refresh') ? refreshReply() : issuesReply(auth, ++issuesCount);
  const response = { data: reply.data, status: reply.status, statusText: '', headers: {}, config, request: {} };
  if (reply.status >= 400) throw new AxiosError('failed', String(reply.status), config, {}, response as never);
  return response as never;
};

beforeEach(() => {
  calls = []; issuesCount = 0;
  http.defaults.adapter = adapter; axios.defaults.adapter = adapter;
  useAuthStore.setState({ accessToken: 'old-token' });
  refreshReply = () => ({ status: 200, data: { data: { tokens: { accessToken: 'new-token', expiresIn: 900 } } } });
});

const refreshes = () => calls.filter((c) => c.url.includes('/auth/refresh')).length;

describe('web client: session invalidation and project-access errors', () => {
  it('401 TOKEN_STALE -> one refresh, request retried with the new token, caller sees success', async () => {
    issuesReply = (auth) => auth === 'Bearer new-token' ? { status: 200, data: { data: [] } } : { status: 401, data: { error: { code: 'TOKEN_STALE' } } };
    const res = await http.get('/projects/p1/issues');
    expect(res.status).toBe(200);
    expect(refreshes()).toBe(1);
    expect(useAuthStore.getState().accessToken).toBe('new-token');
    expect(calls.filter((c) => c.url.includes('/issues')).map((c) => c.auth)).toEqual(['Bearer old-token', 'Bearer new-token']);
  });

  it('concurrent 401s share one refresh', async () => {
    issuesReply = (auth) => auth === 'Bearer new-token' ? { status: 200, data: { data: [] } } : { status: 401, data: { error: { code: 'TOKEN_STALE' } } };
    await Promise.all([http.get('/projects/p1/issues'), http.get('/projects/p2/issues'), http.get('/projects/p3/issues')]);
    expect(refreshes()).toBe(1);
  });

  it('refresh refused (deactivated user): session is cleared and the original 401 reaches the caller', async () => {
    issuesReply = () => ({ status: 401, data: { error: { code: 'TOKEN_STALE' } } });
    refreshReply = () => ({ status: 401, data: { error: { code: 'UNAUTHORIZED' } } });
    await expect(http.get('/projects/p1/issues')).rejects.toMatchObject({ response: { status: 401 } });
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('401 that persists after a successful refresh is not retried again (no loop)', async () => {
    issuesReply = () => ({ status: 401, data: { error: { code: 'TOKEN_STALE' } } });
    await expect(http.get('/projects/p1/issues')).rejects.toMatchObject({ response: { status: 401 } });
    expect(refreshes()).toBe(1);
    expect(calls.filter((c) => c.url.includes('/issues')).length).toBe(2);
  });

  it('403 PROJECT_ACCESS_DENIED: no refresh, no retry, error surfaced with its code', async () => {
    issuesReply = () => ({ status: 403, data: { error: { code: 'PROJECT_ACCESS_DENIED', message: 'You are not a member of this project.' } } });
    await expect(http.get('/projects/p1/issues')).rejects.toMatchObject({ response: { status: 403, data: { error: { code: 'PROJECT_ACCESS_DENIED' } } } });
    expect(refreshes()).toBe(0);
    expect(calls.length).toBe(1);
    expect(useAuthStore.getState().accessToken).toBe('old-token'); // a 403 must not log the user out
  });

  it('400 INVALID_PROJECT_ID: surfaced as is, no refresh', async () => {
    issuesReply = () => ({ status: 400, data: { error: { code: 'INVALID_PROJECT_ID' } } });
    await expect(http.get('/projects/not-a-uuid/issues')).rejects.toMatchObject({ response: { status: 400 } });
    expect(refreshes()).toBe(0);
  });

  it('401 from an /auth/ route is never retried', async () => {
    issuesReply = () => ({ status: 401, data: {} });
    await expect(http.post('/auth/login', {})).rejects.toMatchObject({ response: { status: 401 } });
    expect(refreshes()).toBe(0);
  });
});
