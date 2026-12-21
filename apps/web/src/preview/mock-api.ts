/* eslint-disable @typescript-eslint/no-explicit-any */
// PREVIEW ONLY (branch redesign-preview, never merged): answers every API call
// from fixed sample data, so the redesign can be photographed on a static
// preview site with no backend. All names and numbers are fictional.
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { http } from '../lib/api/client';
import { USER_KEY, useAuthStore } from '../store/auth.store';
import { FIXTURES } from './fixtures';

export const unmatched: string[] = [];

// A "deep empty" value for calls with no fixture: an empty array whose every
// unknown property is another deep-empty value, so list screens show their
// empty state and object screens read zeros instead of crashing.
export function deepEmpty(): any {
  return new Proxy([] as any[], {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
      return deepEmpty();
    },
  });
}

const ok = (data: any, meta?: any) => ({ success: true, data, ...(meta ? { meta } : {}) });

function route(method: string, path: string, params: any): { data: any; meta?: any } | undefined {
  for (const [m, re, fn] of FIXTURES) {
    if (m !== method && m !== '*') continue;
    const match = re.exec(path);
    if (match) return fn(match, params);
  }
  return undefined;
}

export const mockAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toUpperCase();
  const full = `${config.baseURL && !/^https?:/.test(config.url ?? '') && !(config.url ?? '').startsWith(config.baseURL) ? config.baseURL : ''}${config.url ?? ''}`;
  const path = full.replace(/^https?:\/\/[^/]+/, '').replace(/^.*?\/(?:preview-)?api\/v1/, '').split('?')[0];
  if (guest && path === '/auth/refresh') {
    return Promise.reject(Object.assign(new Error('signed out'), { isAxiosError: true, config, response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' } }));
  }
  // The converted file itself (a blob with its name in a header), as the real API answers.
  if (method === 'POST' && path === '/tools/convert/run') {
    const body = JSON.parse(String(config.data ?? '{}'));
    const name = String(body.filename ?? 'file').replace(/\.[^.]*$/, '') + '.' + body.target;
    await new Promise((r) => setTimeout(r, 1200));
    return { data: new Blob(['%PDF-1.7 preview sample'], { type: 'application/pdf' }), status: 200, statusText: 'OK', headers: { 'x-convert-filename': encodeURIComponent(name), 'x-convert-files': '1' }, config, request: {} };
  }
  const hit = route(method, path, config.params ?? {});
  let body: any;
  if (hit) body = ok(hit.data, hit.meta);
  else {
    unmatched.push(`${method} ${path}`);
    body = ok(deepEmpty(), { total: 0, page: 1, perPage: 25, totalPages: 0 });
  }
  await new Promise((r) => setTimeout(r, 30));
  return { data: body, status: 200, statusText: 'OK', headers: {}, config, request: {} };
};

// ?guest on any URL shows the signed-out experience (sign-in pages).
const guest = typeof location !== 'undefined' && /[?&]guest\b/.test(location.search);

export function installMockApi(): void {
  try {
    if (guest) localStorage.removeItem(USER_KEY);
    else {
      localStorage.setItem(USER_KEY, JSON.stringify(FIXTURES_USER));
      useAuthStore.getState().setUser(FIXTURES_USER as never);
    }
  } catch { /* ignore */ }
  axios.defaults.adapter = mockAdapter;
  http.defaults.adapter = mockAdapter;
}

export const FIXTURES_USER = {
  id: 'u-1', email: 'demo@m4os.com', companyId: 'c-1', companyRole: 'super_admin',
  firstName: 'Omar', lastName: 'Haddad', pendingApproval: false, onboardingCompleted: true,
};
