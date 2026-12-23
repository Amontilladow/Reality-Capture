import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StickyNotes } from './StickyNotes';

const api = vi.hoisted(() => ({ listMyTasks: vi.fn(), createMyTask: vi.fn(), updateMyTask: vi.fn(), deleteMyTask: vi.fn(), listTaskUpdates: vi.fn(async () => ({ updates: [] })) }));
vi.mock('../../lib/api/workspace.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/workspace.api')>()), ...api }));

const note = (o: Partial<Record<string, unknown>>) => ({
  id: 'n', kind: 'task', title: 'Note', description: null, notes: null, dueDate: null, dueTime: null, priority: 'medium', status: 'todo',
  completedAt: null, projectId: null, projectName: null, linkedType: null, linkedId: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  color: 'yellow', pinned: false, remindMinutes: null, mine: true, ...o,
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><StickyNotes /></QueryClientProvider>);
}
const deck = () => screen.getByRole('group', { name: /Sticky notes deck/ });
const transformOf = (title: string) => (screen.getByRole('button', { name: `Edit ${title}` }).closest('li') as HTMLElement).style.transform;

describe('StickyNotes deck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never;
    api.listMyTasks.mockResolvedValue([
      note({ id: 'a', title: 'Order rebar', color: 'pink', createdAt: '2026-12-02T00:00:00Z' }),
      note({ id: 'b', title: 'Pinned memo', pinned: true, color: 'blue' }),
      note({ id: 'c', title: 'Finished thing', status: 'done' }),
      note({ id: 'd', title: 'Dated task', dueDate: '2026-12-08', dueTime: '10:00', remindMinutes: 15 }),
    ]);
    api.createMyTask.mockResolvedValue(note({ id: 'new' }));
    api.updateMyTask.mockResolvedValue(note({}));
    api.deleteMyTask.mockResolvedValue({ id: 'a' });
  });

  it('piles the open notes with the pinned one on top and hides finished ones', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Edit Pinned memo' });
    const lis = within(deck()).getAllByRole('listitem');
    expect(lis[0]).toHaveTextContent('Pinned memo');
    expect(screen.queryByText('Finished thing')).not.toBeInTheDocument();
    expect(Number(lis[0].style.zIndex)).toBeGreaterThan(Number(lis[1].style.zIndex));
  });

  it('fans out when the mouse enters and stands the hovered note up', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Edit Pinned memo' });
    const closed = transformOf('Order rebar');
    fireEvent.pointerEnter(deck(), { pointerType: 'mouse' });
    const opened = transformOf('Order rebar');
    expect(opened).not.toBe(closed);
    const li = screen.getByRole('button', { name: 'Edit Order rebar' }).closest('li') as HTMLElement;
    fireEvent.pointerEnter(li, { pointerType: 'mouse' });
    expect(li.style.zIndex).toBe('100');
    fireEvent.pointerLeave(deck(), { pointerType: 'mouse' });
    expect(transformOf('Order rebar')).toBe(closed);
  });

  it('lights the deck and the lifted note while the pointer is over them', async () => {
    renderIt();
    await screen.findByRole('button', { name: 'Edit Pinned memo' });
    const glow = () => deck().querySelector('div[aria-hidden="true"]') as HTMLElement;
    expect(glow().style.opacity).toBe('0');
    fireEvent.pointerEnter(deck(), { pointerType: 'mouse' });
    fireEvent.pointerMove(deck(), { pointerType: 'mouse', clientX: 40, clientY: 30 });
    expect(glow().style.opacity).toBe('1');
    const li = screen.getByRole('button', { name: 'Edit Order rebar' }).closest('li') as HTMLElement;
    fireEvent.pointerEnter(li, { pointerType: 'mouse' });
    expect((li.querySelector('span[aria-hidden="true"]') as HTMLElement).style.opacity).toBe('1');
  });

  it('walks between notes with the arrow keys', async () => {
    renderIt();
    const first = await screen.findByRole('button', { name: 'Edit Pinned memo' });
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Edit Order rebar' })).toHaveFocus();
  });

  it('on touch, the first tap fans the deck out instead of pressing a button', async () => {
    renderIt();
    const pin = await screen.findByRole('button', { name: 'Unpin Pinned memo' });
    fireEvent.pointerDown(deck(), { pointerType: 'touch' });
    fireEvent.click(pin);
    expect(api.updateMyTask).not.toHaveBeenCalled();
    fireEvent.click(pin);
    await waitFor(() => expect(api.updateMyTask).toHaveBeenCalledWith('b', { pinned: false }));
  });

  it('creates a plain note with no date or reminder', async () => {
    renderIt();
    await userEvent.type(await screen.findByLabelText('Quick note'), 'Call the surveyor{Enter}');
    const body = api.createMyTask.mock.calls[0][0];
    expect(body).toMatchObject({ title: 'Call the surveyor', kind: 'task', color: 'yellow' });
    expect(body).not.toHaveProperty('dueDate');
    expect(body).not.toHaveProperty('remindMinutes');
  });

  it('has no date, time or reminder fields in the editor', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: '+ New note' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByLabelText('Date')).not.toBeInTheDocument();
    expect(within(dlg).queryByLabelText('Time')).not.toBeInTheDocument();
    expect(within(dlg).queryByLabelText(/Reminder/)).not.toBeInTheDocument();
    await userEvent.type(within(dlg).getByLabelText('Note'), 'Site walk');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Green' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: 'high' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add note' }));
    expect(api.createMyTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Site walk', color: 'green', priority: 'high', kind: 'task' }));
  });

  it('lets an older dated note be taken off the calendar', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Dated task' }));
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByLabelText(/Take this note off my calendar/));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('d', expect.objectContaining({ dueDate: null, dueTime: null, remindMinutes: null }));
  });

  it('pins, completes, restores and asks before deleting', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Pin Order rebar' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { pinned: true });
    await userEvent.click(screen.getByRole('button', { name: 'Mark Order rebar done' }));
    expect(api.updateMyTask).toHaveBeenCalledWith('a', { status: 'done' });
    await userEvent.click(screen.getByRole('button', { name: 'Delete Order rebar' }));
    expect(api.deleteMyTask).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete Order rebar' }));
    expect(api.deleteMyTask).toHaveBeenCalledWith('a');
  });

  it('switches to a grid of all notes', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('radio', { name: 'grid' }));
    expect(screen.queryByRole('group', { name: /Sticky notes deck/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Order rebar' })).toBeInTheDocument();
  });

  it('a task someone gave me opens to answer, never in the note editor, and has no Delete', async () => {
    api.listMyTasks.mockResolvedValue([
      note({ id: 'r', title: 'Check sleeves', assignedById: 'boss', assignedByName: 'Ammar D', assigneeId: 'me', steps: [] }),
    ]);
    const user = userEvent.setup();
    renderIt();
    const answer = await screen.findByRole('button', { name: 'Answer Check sleeves' });
    expect(screen.queryByRole('button', { name: 'Delete Check sleeves' })).not.toBeInTheDocument();
    await user.click(answer);
    expect(await screen.findByRole('dialog', { name: 'Task from Ammar D' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(api.updateMyTask).not.toHaveBeenCalled();
  });
});
