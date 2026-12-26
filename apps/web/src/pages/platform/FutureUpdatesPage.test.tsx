import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { FutureUpdate } from '../../lib/api/future-updates.api';

const api = vi.hoisted(() => ({ listFutureUpdates: vi.fn() }));
vi.mock('../../lib/api/future-updates.api', () => api);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'Not found.' }));

import FutureUpdatesPage from './FutureUpdatesPage';
import { sinceLine } from '../../lib/future-updates';

const item = (o: Partial<FutureUpdate>): FutureUpdate => ({
  id: 'x', name: 'Item', summary: 'Does a thing.', area: 'Mail and alerts', status: 'off', since: '2026-12-20', why: 'Because.',
  needs: ['server_setting'], steps: ['Set the switch.'], cost: null, onNow: false, checkedBy: 'server', ...o,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><FutureUpdatesPage /></MemoryRouter></QueryClientProvider>);
}

describe('FutureUpdatesPage (Platform Owner only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listFutureUpdates.mockResolvedValue([
      item({ id: 'oi', name: 'OpenInbox mail intake', status: 'held', since: '2026-12-26', needs: ['migration', 'server_setting'], migrations: [139], steps: ['Deploy it.', 'Release migration 139.'] }),
      item({ id: 'wa', name: 'WhatsApp alerts', since: '2026-12-25', needs: ['outside_setup', 'cost'], cost: 'Meta charges per conversation.' }),
      item({ id: 'tg', name: 'Telegram bot', status: 'not_built', area: 'Mail and alerts', onNow: null, checkedBy: 'none' }),
      item({ id: 'cad', name: 'CAD workstation step', area: 'Toolbox', onNow: true }),
    ]);
  });

  it('lists what is waiting with its status, why, needs, cost and steps, and counts it', async () => {
    renderIt();
    const oi = await screen.findByRole('article', { name: 'OpenInbox mail intake' });
    expect(within(oi).getByText('Held')).toBeInTheDocument();
    expect(within(oi).getByText('Migration 139')).toBeInTheDocument();
    expect(within(oi).getByText(/How to turn it on \(2 steps\)/)).toBeInTheDocument();
    expect(within(oi).getByText('Release migration 139.')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'WhatsApp alerts' })).getByText('Meta charges per conversation.')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Telegram bot' })).getByText('Not built yet')).toBeInTheDocument();
    expect(screen.getByText('Waiting to switch on').parentElement?.parentElement).toHaveTextContent('3');
  });

  it('moves a feature that is on now out of the waiting list', async () => {
    renderIt();
    await screen.findByRole('article', { name: 'OpenInbox mail intake' });
    expect(screen.getByText('Already switched on')).toBeInTheDocument();
    const cad = screen.getByRole('article', { name: 'CAD workstation step' });
    expect(within(cad).getByText('On now')).toBeInTheDocument();
  });

  it('filters by status and by search', async () => {
    renderIt();
    await screen.findByRole('article', { name: 'OpenInbox mail intake' });
    await userEvent.click(screen.getByRole('tab', { name: /Not built yet/ }));
    expect(screen.queryByRole('article', { name: 'OpenInbox mail intake' })).toBeNull();
    expect(screen.getByRole('article', { name: 'Telegram bot' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /^All/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search features' }), 'whatsapp');
    expect(screen.getByRole('article', { name: 'WhatsApp alerts' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Telegram bot' })).toBeNull();
  });

  it('has no switch: nothing on the page turns a feature on', async () => {
    renderIt();
    await screen.findByRole('article', { name: 'OpenInbox mail intake' });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows the server answer when the caller is not the owner', async () => {
    api.listFutureUpdates.mockRejectedValue(new Error('404'));
    renderIt();
    expect(await screen.findByText('Not found.')).toBeInTheDocument();
  });

  it('says how long each item has been waiting', () => {
    const now = Date.parse('2026-12-27T08:00:00Z');
    expect(sinceLine(item({ status: 'held', since: '2026-12-26' }), now)).toBe('Held since 26 Dec 2026 (1 day ago)');
    expect(sinceLine(item({ since: '2026-12-20' }), now)).toBe('Off since 20 Dec 2026 (7 days ago)');
    expect(sinceLine(item({ since: null }), now)).toBe('Never switched on');
  });
});
