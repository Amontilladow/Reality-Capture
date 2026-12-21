import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { http } from './api/client';
import { useAuthStore } from '../store/auth.store';
import { useSessionBootstrap } from './hooks/use-session-bootstrap';
import RfiExternalPage from '../pages/external/RfiExternalPage';
import ProgressReportExternalPage from '../pages/external/ProgressReportExternalPage';
import DocumentExternalPage from '../pages/external/DocumentExternalPage';

// Regression: the three share-token pages (valid, expired/revoked, invalid
// token) behave exactly as before, and none of them triggers the silent
// session refresh. Runs the real pages and the real bootstrap hook against a
// fake HTTP adapter that records every request and answers like the API's
// public token endpoints (200 / 403 LINK_EXPIRED / 404 LINK_INVALID).

type Outcome = 'valid' | 'expired' | 'invalid';
const requests: string[] = [];

const REPORT = {
  project: { name: 'Marina Tower', code: 'MT-01' }, building: null, level: null,
  dateFrom: '2026-11-01', dateTo: '2026-11-30', captureCount: 3,
  captures: [], newIssues: [], closedIssues: [], overdueIssues: [], blockers: [], elementProgress: null,
};
const BODIES: Record<string, unknown> = {
  '/public/rfis/external/': {
    subject: 'Slab edge detail', question: 'Confirm rebar spacing at slab edge.', status: 'open', action: 'respond',
    organizationSlot: 'main_contractor', attachments: [], comments: [],
  },
  '/public/progress-reports/': REPORT,
  '/public/documents/': { title: 'Shop drawing SD-101', docType: 'shop_drawing', documentNumber: 'SD-101', revision: 'B', downloadUrl: 'https://files.example/sd-101.pdf' },
};
const MESSAGES = { expired: 'This link has expired.', invalid: 'This link is not valid.' };

function answer(config: InternalAxiosRequestConfig) {
  const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
  requests.push(`${(config.method ?? 'get').toUpperCase()} ${url}`);
  const m = url.match(/(\/public\/(?:rfis\/external|progress-reports|documents)\/)([^/?]+)/);
  if (!m) throw new Error(`unexpected request ${url}`);
  const outcome = m[2].split('-')[0] as Outcome;
  const respond = (status: number, data: unknown) => ({ status, statusText: String(status), headers: {}, config, data });
  if (outcome === 'valid') return Promise.resolve(respond(200, { data: BODIES[m[1]], meta: {} }));
  const status = outcome === 'expired' ? 403 : 404;
  const res = respond(status, { error: { code: outcome === 'expired' ? 'LINK_EXPIRED' : 'LINK_INVALID', message: MESSAGES[outcome] } });
  return Promise.reject(new AxiosError(MESSAGES[outcome], String(status), config, null, res));
}

function Harness() {
  useSessionBootstrap();
  return (
    <Routes>
      <Route path="/rfi/external/:token" element={<RfiExternalPage />} />
      <Route path="/progress-report/:token" element={<ProgressReportExternalPage />} />
      <Route path="/documents/external/:token" element={<DocumentExternalPage />} />
    </Routes>
  );
}

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Harness /></MemoryRouter>
    </QueryClientProvider>,
  );
}

const PAGES = [
  { name: 'RFI', base: '/rfi/external/', ok: 'Slab edge detail' },
  { name: 'progress report', base: '/progress-report/', ok: 'Marina Tower' },
  { name: 'document', base: '/documents/external/', ok: 'Shop drawing SD-101' },
];

let savedHttp: AxiosAdapter | undefined;
let savedAxios: AxiosAdapter | undefined;
beforeEach(() => {
  requests.length = 0;
  localStorage.clear();
  useAuthStore.setState({ accessToken: null, user: null, isHydrated: false });
  savedHttp = http.defaults.adapter as AxiosAdapter | undefined;
  savedAxios = axios.defaults.adapter as AxiosAdapter | undefined;
  http.defaults.adapter = answer as unknown as AxiosAdapter;
  axios.defaults.adapter = answer as unknown as AxiosAdapter;
});
afterEach(() => {
  http.defaults.adapter = savedHttp;
  axios.defaults.adapter = savedAxios;
  vi.restoreAllMocks();
});

describe.each(PAGES)('$name token link', ({ base, ok }) => {
  it('valid token: renders the content, calls only the public endpoint, no auth refresh', async () => {
    open(`${base}valid-token-0001`);
    expect(await screen.findByText(new RegExp(ok))).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatch(/GET .*\/public\//);
    expect(requests.some((r) => r.includes('/auth/'))).toBe(false);
  });

  it('expired or revoked token: shows the API message (403), no auth refresh, no retry', async () => {
    open(`${base}expired-token-0001`);
    expect(await screen.findByText(MESSAGES.expired)).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(requests.some((r) => r.includes('/auth/'))).toBe(false);
  });

  it('invalid token: shows the API message (404), no auth refresh, no retry', async () => {
    open(`${base}invalid-token-0001`);
    expect(await screen.findByText(MESSAGES.invalid)).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(requests.some((r) => r.includes('/auth/'))).toBe(false);
  });

  it('a signed-in browser also makes no refresh call, so its refresh cookie is not rotated', async () => {
    localStorage.setItem('eos.user', '{"id":"u1"}');
    open(`${base}valid-token-0001`);
    expect(await screen.findByText(new RegExp(ok))).toBeTruthy();
    await waitFor(() => expect(useAuthStore.getState().isHydrated).toBe(true));
    expect(requests.some((r) => r.includes('/auth/'))).toBe(false);
  });
});
