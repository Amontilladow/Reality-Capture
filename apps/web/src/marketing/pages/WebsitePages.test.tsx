import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import StatusPage from './StatusPage';
import DemoPage from './DemoPage';
import DevelopersPage, { ENDPOINTS, WEBHOOK_EVENTS, SECTIONS } from './DevelopersPage';
import { OPENAPI_OPERATIONS } from '../agent-discovery';
import type { StatusSummary } from '../../lib/api/public-site.api';

const day = (date: string, level: 'ok' | 'none' | 'minor' = 'ok') => ({ date, uptime: level === 'none' ? null : level === 'ok' ? 1 : 0.995, level, incidents: [] });
const days = Array.from({ length: 90 }, (_, i) => day(`2026-${String(10 + Math.floor(i / 31)).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`, i < 80 ? 'none' : i === 85 ? 'minor' : 'ok'));
const SUMMARY: StatusSummary = {
  overall: 'degraded', generatedAt: new Date().toISOString(), monitoringSince: '2026-12-26T10:00:00.000Z', intervalMinutes: 5,
  components: [
    { key: 'website', name: 'Website', description: 'www.m4os.com', state: 'operational', uptime90: 1, lastCheckedAt: new Date().toISOString(), days },
    { key: 'storage', name: 'File storage', description: 'Uploads', state: 'degraded', uptime90: 0.9987, lastCheckedAt: new Date().toISOString(), days },
  ],
  activeIncidents: [{
    id: 'i1', title: 'Slow drawing uploads', impact: 'minor', status: 'investigating', components: ['storage'],
    startedAt: '2026-12-26T11:00:00.000Z', resolvedAt: null, updatedAt: '2026-12-26T11:00:00.000Z',
    updates: [{ id: 'u1', status: 'investigating', message: 'We are looking into slow uploads.', createdAt: '2026-12-26T11:00:00.000Z' }],
  }],
  pastIncidents: [],
};

const page = (el: JSX.Element, at = '/') => render(<MemoryRouter initialEntries={[at]}>{el}</MemoryRouter>);
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('Status page', () => {
  it('prerenders the page frame without data or network', () => {
    const html = renderToString(<StaticRouter location="/status"><StatusPage /></StaticRouter>);
    expect(html).toContain('M4OS system status');
    expect(html).toContain('Checking live status');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the overall state, open incidents, every component and its uptime', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: SUMMARY }) });
    page(<StatusPage />, '/status');
    expect(await screen.findByText('Some systems are slower than usual')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Slow drawing uploads' })).toBeInTheDocument();
    expect(screen.getByText('We are looking into slow uploads.', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'File storage' })).toBeInTheDocument();
    expect(screen.getByText('99.87% uptime')).toBeInTheDocument();
    expect(screen.getByText('No incidents reported in the last 90 days.')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/status$/);
  });

  it('says plainly when the service cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    page(<StatusPage />, '/status');
    expect(await screen.findByText('We can’t reach the M4OS service right now')).toBeInTheDocument();
  });
});

describe('Demo page', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/Full name/), 'Sara Ahmed');
    await user.type(screen.getByLabelText(/Work email/), 'sara@example.com');
    await user.type(screen.getByLabelText(/^Company \*/), 'Gulf Builders');
  }

  it('sends the request with the chosen interests and thanks the visitor', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue({ ok: true, status: 204, json: async () => ({}) });
    page(<DemoPage />, '/demo');
    await fill(user);
    await user.click(screen.getByLabelText('BIM coordination'));
    await user.selectOptions(screen.getByLabelText(/Company size/), '51-200');
    await user.click(screen.getByRole('button', { name: 'Request a demo' }));
    expect(await screen.findByText('Thank you, your request has been received')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/demo-requests$/);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ name: 'Sara Ahmed', email: 'sara@example.com', company: 'Gulf Builders', companySize: '51-200', interests: ['bim'] });
    expect(body.website).toBeUndefined();
    expect(typeof body.elapsedMs).toBe('number');
  });

  it('shows a clear message when the visitor has sent too many requests', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    page(<DemoPage />, '/demo');
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Request a demo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');
  });

  it('marks the required fields and keeps the spam trap out of reach', () => {
    page(<DemoPage />, '/demo');
    expect(screen.getByLabelText(/Full name/)).toBeRequired();
    expect(screen.getByLabelText(/Work email/)).toBeRequired();
    expect(screen.getByLabelText(/Job title/)).not.toBeRequired();
    const trap = document.querySelector('input[name="website"]') as HTMLInputElement;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('Developer docs', () => {
  it('lists exactly the Public API routes in the OpenAPI file', () => {
    expect(ENDPOINTS.map((e) => `${e.method} ${e.path}`)).toEqual([...OPENAPI_OPERATIONS]);
  });

  it('lists exactly the webhook events the API sends', () => {
    const src = readFileSync(path.resolve(__dirname, '../../../../api/src/modules/webhooks/webhook-events.ts'), 'utf8');
    const events = [...src.matchAll(/'([a-z]+\.[a-z_]+)'/g)].map((m) => m[1]);
    expect(WEBHOOK_EVENTS.map((e) => e.name)).toEqual(events);
  });

  it('documents the signature header and the retry policy the delivery code really uses', () => {
    const processor = readFileSync(path.resolve(__dirname, '../../../../api/src/modules/webhooks/processors/webhook-delivery.processor.ts'), 'utf8');
    const module = readFileSync(path.resolve(__dirname, '../../../../api/src/modules/webhooks/webhooks.module.ts'), 'utf8');
    expect(processor).toContain("'X-Webhook-Signature': `sha256=${signature}`");
    expect(processor).toContain('DELIVERY_TIMEOUT_MS = 10_000');
    expect(module).toMatch(/attempts: 5,/);
    expect(module).toMatch(/backoff: \{ type: 'exponential', delay: 5000 \}/);
  });

  it('has an anchor for every section in its page navigation', () => {
    page(<DevelopersPage />, '/developers');
    const nav = screen.getByRole('navigation', { name: 'On this page' });
    for (const s of SECTIONS) {
      expect(within(nav).getByRole('link', { name: s.label })).toHaveAttribute('href', `#${s.id}`);
      expect(document.getElementById(s.id)).not.toBeNull();
    }
  });

  it('copies a code sample', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    page(<DevelopersPage />, '/developers');
    await user.click(screen.getByRole('button', { name: 'Copy Shell (curl)' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('X-API-Key')));
  });
});
