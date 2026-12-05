import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StickyNotes } from './StickyNotes';
import { addDays, dueLabel, isOverdue } from './note-dates';

const api = vi.hoisted(() => ({ listMyTasks: vi.fn(), createMyTask: vi.fn(), updateMyTask: vi.fn(), deleteMyTask: vi.fn() }));
vi.mock('../../lib/workspace.api', async (orig) => ({ ...(await orig<typeof import('../../lib/workspace.api')>()), ...api }));
vi.mock('./hooks', () => ({
  useToday: () => '2026-12-05',
  usePreferences: () => ({ timeZone: 'Asia/Dubai', hour12: false, prefs: { timezone: 'Asia/Dubai' }, update: vi.fn() }),
}));
vi.mock('../../lib/push', () => ({ getPushPublicKey: vi.fn().mockResolvedValue(null), getPushState: vi.fn(), enablePush: vi.fn(), disablePush: vi.fn() }));

const note = (o: Partial<Record<string, unknown>>) => ({
  id: 'n', kind: 'task', title: 'Note', description: null, notes: null, dueDate: null, dueTime: null, priority: 'medium', status: 'todo',
  completedAt: null, projectId: null, projectName: null, linkedType: null, linkedId: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  color: 'yellow', pinned: false, remindMinutes: null, ...o,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><StickyNotes /></QueryClientProvider>);
}

describe('StickyNotes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listMyTasks.mockResolvedValue([
      note({ id: 'a', title: 'Order rebar', dueDate: '2026-12-06', dueTime: '09:00', remindMinutes: 15, color: 'pink' }),
      note({ id: 'b', title: 'Pinned memo', pinned: true, color: 'blue' }),
      note({ id: 'c', title: 'Finished thing', status: 'done' }),
    ]);
    api.createMyTask.mockResolvedValue(note({ id: 'new' }));
    api.updateMyTask.mockResolvedValue(note({}));
    api.deleteMyTask.mockResolvedValue({ id: 'a' });
  });

  it('shows open notes with pinned first, and keeps done notes out of the way', async () => {
    renderIt();
    const edit = await screen.findAllByRole('button', { name: /^Edit / });
    expect(edit[0]).toHaveAccessibleName('Edit Pinned memo');
    expect(screen.queryByText('Finished thing')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Done (1)' }));
    expect(screen.getByText('Finished thing')).toBeInTheDocument();
  });

  it('creates a quick note with Enter', async () => {
    renderIt();
    await userEvent.type(await screen.findByLabelText('Quick note'), 'Call the surveyor{Enter}');
    expect(api.createMyTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Call the surveyor', color: 'yellow' }));
  });

  it('creates a coloured note with a date, time and reminder from the editor', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: '+ New note' }));
    const dlg = await screen.findByRole('dialog');
    await userEvent.type(within(dlg).getByLabelText('Note'), 'Site walk');
    await userEvent.type(within(dlg).getByLabelText('Date'), '2026-12-08');
    await userEvent.type(within(dlg).getByLabelText('Time'), '10:30');
    await userEvent.selectOptions(within(dlg).getByLabelText(/Reminder/), '30');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Green' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: 'high' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add note' }));
    expect(api.createMyTask).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Site walk', dueDate: '2026-12-08', dueTime: '10:30', remindMinutes: 30, color: 'green', priority: 'high', kind: 'reminder',
    }));
  });

  it('pins, completes and postpones', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Pin Order rebar' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { pinned: true });
    await userEvent.click(screen.getByRole('button', { name: 'Mark Order rebar done' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { status: 'done' });
    await userEvent.click(screen.getByRole('button', { name: 'Postpone Order rebar' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'In 1 hour' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { dueDate: '2026-12-06', dueTime: '10:00' });
    await userEvent.click(screen.getByRole('button', { name: 'Postpone Order rebar' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Tomorrow' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { dueDate: '2026-12-06' });
  });

  it('asks before deleting', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Order rebar' }));
    expect(api.deleteMyTask).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete Order rebar' }));
    expect(api.deleteMyTask).toHaveBeenCalledWith('a');
  });
});

describe('note dates', () => {
  it('labels and flags overdue', () => {
    expect(dueLabel({ dueDate: '2026-12-05', dueTime: '14:00' }, '2026-12-05')).toBe('Today 14:00');
    expect(dueLabel({ dueDate: '2026-12-06', dueTime: null }, '2026-12-05')).toBe('Tomorrow');
    expect(dueLabel({ dueDate: null, dueTime: null }, '2026-12-05')).toBeNull();
    expect(isOverdue({ dueDate: '2026-12-04', dueTime: null, status: 'todo' }, '2026-12-05', '10:00')).toBe(true);
    expect(isOverdue({ dueDate: '2026-12-05', dueTime: '09:00', status: 'todo' }, '2026-12-05', '10:00')).toBe(true);
    expect(isOverdue({ dueDate: '2026-12-05', dueTime: '11:00', status: 'todo' }, '2026-12-05', '10:00')).toBe(false);
    expect(isOverdue({ dueDate: '2026-12-04', dueTime: null, status: 'done' }, '2026-12-05', '10:00')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
