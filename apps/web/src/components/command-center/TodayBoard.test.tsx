import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TodayBoard } from './TodayBoard';

const api = vi.hoisted(() => ({ listTodayDeferrals: vi.fn(), deferTodayItem: vi.fn(), undoTodayDeferral: vi.fn() }));
vi.mock('../../lib/api/workspace.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/workspace.api')>()), ...api }));
vi.mock('./hooks', () => ({
  useToday: () => '2026-12-05',
  useAgenda: () => ({
    isLoading: false,
    data: { items: [
      { key: 'event:caldav:a', source: 'event', id: 'a', category: 'meetings', title: 'Design review', reference: null, date: '2026-12-05', time: '10:00', endTime: '11:00', status: 'x', priority: null, done: false, mine: true, projectId: null, projectName: null, url: 'https://meet.example.com/x' },
      { key: 'task:t1', source: 'task', id: 't1', category: 'my_tasks', title: 'Send submittal', reference: null, date: '2026-12-05', time: '14:00', status: 'todo', priority: 'high', done: false, mine: true, projectId: null, projectName: 'Tower A' },
      { key: 'task:done', source: 'task', id: 'd', category: 'my_tasks', title: 'Already done', reference: null, date: '2026-12-05', time: '09:00', status: 'done', priority: null, done: true, mine: true, projectId: null, projectName: null },
    ] },
  }),
}));

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><TodayBoard /></QueryClientProvider>);
}

describe('TodayBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listTodayDeferrals.mockResolvedValue([]);
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never;
  });

  it('lists today\'s open items in time order and hides finished ones', async () => {
    renderIt();
    expect(await screen.findByText('2 items today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Design review' })).toBeInTheDocument();
    expect(screen.queryByText('Already done')).not.toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
  });

  it('pages to the next note', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Next note' }));
    expect(await screen.findByText('2/2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Send submittal' })).toBeInTheDocument();
  });

  it('records a deferral from the sheet (reduced motion) and says the calendar is untouched', async () => {
    api.deferTodayItem.mockResolvedValue({ id: 'd1' });
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Open Design review' }));
    await userEvent.type(screen.getByLabelText(/Reason/), 'clash with site visit');
    await userEvent.click(screen.getByRole('button', { name: "Can't make it" }));
    await vi.waitFor(() => expect(api.deferTodayItem).toHaveBeenCalledWith({
      itemKey: 'event:caldav:a', source: 'event', itemId: 'a', date: '2026-12-05', reason: 'clash with site visit', newDate: undefined,
    }));
    expect(await screen.findByText(/Your calendar was not changed/)).toBeInTheDocument();
  });

  it('offers a new date for personal tasks only, and sends it', async () => {
    api.deferTodayItem.mockResolvedValue({ id: 'd2' });
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Next note' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Open Send submittal' }));
    await userEvent.type(screen.getByLabelText(/Move the task to/), '2026-12-08');
    await userEvent.click(screen.getByRole('button', { name: "Can't make it" }));
    await vi.waitFor(() => expect(api.deferTodayItem).toHaveBeenCalledWith(expect.objectContaining({ source: 'task', itemId: 't1', newDate: '2026-12-08' })));
  });

  it('shows an existing deferral with an Undo that restores it', async () => {
    api.listTodayDeferrals.mockResolvedValue([{ id: 'd9', itemKey: 'event:caldav:a', source: 'event', itemId: 'a', localDate: '2026-12-05', reason: null, newDate: null, createdAt: '' }]);
    api.undoTodayDeferral.mockResolvedValue({ id: 'd9' });
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Open Design review' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(api.undoTodayDeferral).toHaveBeenCalledWith('d9'));
  });
});
