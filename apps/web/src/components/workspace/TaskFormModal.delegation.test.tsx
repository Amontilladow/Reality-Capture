import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Task delegation form: only positions that may assign see the picker, the picker lists the chosen project's people,
// and a task someone else gave you is read-only: you answer it with a status, you never rewrite or delete it.
const createMyTask = vi.fn(async (b: unknown) => b);
const updateMyTask = vi.fn(async (_id: string, b: unknown) => b);
const addTaskUpdate = vi.fn(async (_id: string, b: unknown) => b);
const listTaskUpdates = vi.fn();
vi.mock('../../lib/api/workspace.api', () => ({
  createMyTask: (b: unknown) => createMyTask(b),
  updateMyTask: (id: string, b: unknown) => updateMyTask(id, b),
  addTaskUpdate: (id: string, b: unknown) => addTaskUpdate(id, b),
  listTaskUpdates: (id: string) => listTaskUpdates(id),
  deleteMyTask: vi.fn(),
}));
vi.mock('../../store/toast.store', () => ({ showToast: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({
  listProjects: async () => ({ data: [{ id: 'p1', name: 'Yamm Beach Villas' }] }),
  getAssignableMembers: async () => [
    { userId: 'me', firstName: 'Moe', lastName: 'A', email: 'm@x.co', role: 'project_lead' },
    { userId: 'u2', firstName: 'Sara', lastName: 'K', email: 's@x.co', role: 'viewer' },
  ],
}));
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));
vi.mock('../command-center/hooks', () => ({ useInvalidateWorkspace: () => () => undefined }));

import { TaskFormModal } from './TaskFormModal';
import { useAuthStore } from '../../store/auth.store';

const asRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'me', email: 'm@x.co', companyId: 'c', companyRole, firstName: 'M', lastName: 'A', pendingApproval: false } as never });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const received = { id: 't1', kind: 'task', title: 'Clash report', description: 'd', notes: null, dueDate: null, dueTime: null, priority: 'medium', status: 'todo',
  completedAt: null, projectId: 'p1', projectName: 'Yamm Beach Villas', linkedType: null, linkedId: null, createdAt: '', updatedAt: '', color: null, pinned: false,
  remindMinutes: null, repeatRule: null, steps: [{ text: 'Run the clash test', done: false }], sourceUrl: null, mine: true, assigneeId: 'me', assigneeName: 'Moe A', assignedById: 'boss', assignedByName: 'Ammar D',
  lastUpdateMessage: null, lastUpdateStatus: null, lastUpdateAt: null, lastUpdateBy: null };
const answer = { id: 'u1', taskId: 't1', authorId: 'me', authorName: 'Moe A', authorRole: 'assignee', statusFrom: 'todo', statusTo: 'blocked', message: 'Waiting for the MEP model.', createdAt: '2026-12-23T10:00:00Z' };

describe('TaskFormModal delegation', () => {
  beforeEach(() => {
    createMyTask.mockClear(); updateMyTask.mockClear(); addTaskUpdate.mockClear();
    listTaskUpdates.mockReset().mockResolvedValue({ task: received, updates: [answer] });
  });

  it('a Draftsman does not get an Assign to picker', () => {
    asRole('civil_draftsman');
    wrap(<TaskFormModal open onClose={() => undefined} defaults={{ projectId: 'p1' }} />);
    expect(screen.queryByLabelText('Assign to')).toBeNull();
  });

  it('a BIM Coordinator picks a project person and the task is sent with that assignee', async () => {
    asRole('bim_coordinator');
    const user = userEvent.setup();
    wrap(<TaskFormModal open onClose={() => undefined} defaults={{ projectId: 'p1' }} />);
    await user.type(screen.getByLabelText('Title'), 'Update model');
    await user.click(await screen.findByRole('combobox', { name: 'Assign to' }));
    await user.click(await screen.findByRole('option', { name: 'Sara K' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createMyTask).toHaveBeenCalled());
    expect(createMyTask.mock.calls[0][0]).toMatchObject({ title: 'Update model', assigneeId: 'u2', projectId: 'p1' });
  });

  it('a task assigned to you opens read only: no fields to edit, no Save, no Delete', async () => {
    asRole('bim_coordinator');
    wrap(<TaskFormModal open onClose={() => undefined} task={received as never} />);
    expect(screen.getByRole('dialog', { name: 'Task from Ammar D' })).toBeTruthy();
    expect(await screen.findByText('Clash report')).toBeTruthy();
    for (const field of ['Title', 'Due date', 'Priority', 'Project', 'Description', 'Notes', 'Assign to']) expect(screen.queryByLabelText(field)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    // what was answered before is shown
    expect(await screen.findByText('Waiting for the MEP model.')).toBeTruthy();
  });

  it('the assignee sends an answer with a status; Blocked needs a reason', async () => {
    asRole('bim_coordinator');
    const user = userEvent.setup();
    wrap(<TaskFormModal open onClose={() => undefined} task={received as never} />);
    const group = await screen.findByRole('radiogroup', { name: 'Status' });
    expect(Array.from(group.querySelectorAll('[role=radio]')).map((b) => b.textContent)).toEqual(['In progress', 'Blocked', 'Done']);
    await user.click(screen.getByRole('radio', { name: 'Blocked' }));
    await user.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/what is blocking it/);
    expect(addTaskUpdate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: 'Done' }));
    await user.type(screen.getByLabelText('Your answer'), 'All sleeves confirmed.');
    await user.click(screen.getByRole('button', { name: 'Send answer' }));
    await waitFor(() => expect(addTaskUpdate).toHaveBeenCalledWith('t1', { status: 'done', message: 'All sleeves confirmed.' }));
    expect(updateMyTask).not.toHaveBeenCalled();
  });

  it('the assignee can tick a step (nothing else changes)', async () => {
    asRole('bim_coordinator');
    const user = userEvent.setup();
    wrap(<TaskFormModal open onClose={() => undefined} task={received as never} />);
    await user.click(await screen.findByRole('checkbox', { name: 'Step 1 done: Run the clash test' }));
    await waitFor(() => expect(updateMyTask).toHaveBeenCalledWith('t1', { steps: [{ text: 'Run the clash test', done: true }] }));
  });

  it('the Technical Manager or Super Admin sees the task and its answers, read only, with no answer box', async () => {
    asRole('technical_manager');
    const seen = { ...received, mine: false, assigneeId: 'u9', assigneeName: 'Rahul K' };
    listTaskUpdates.mockResolvedValue({ task: seen, updates: [answer] });
    wrap(<TaskFormModal open onClose={() => undefined} task={seen as never} />);
    expect(await screen.findByText('Waiting for the MEP model.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send/ })).toBeNull();
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Step 1 done: Run the clash test' })).toBeDisabled();
  });

  it('the person who assigned it keeps the edit form and can reply on the answers', async () => {
    asRole('engineering_manager');
    useAuthStore.setState({ user: { id: 'boss', email: 'b@x.co', companyId: 'c', companyRole: 'engineering_manager', firstName: 'A', lastName: 'D', pendingApproval: false } as never });
    const gave = { ...received, mine: false, assigneeId: 'me' };
    const user = userEvent.setup();
    wrap(<TaskFormModal open onClose={() => undefined} task={gave as never} />);
    expect(screen.getByLabelText('Title')).toHaveValue('Clash report');
    expect(await screen.findByText('Waiting for the MEP model.')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'In progress' }));
    await user.type(screen.getByLabelText('Reply'), 'Use the Rev 04 model.');
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(addTaskUpdate).toHaveBeenCalledWith('t1', { status: 'in_progress', message: 'Use the Rev 04 model.' }));
  });
});
