import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import MyTasksPage from './MyTasksPage';
import * as ws from '../lib/api/workspace.api';
import { useAuthStore } from '../store/auth.store';
import type { RankedItem, UserTask, WorkspaceResponse } from '../lib/api/workspace.api';

vi.mock('../lib/api/workspace.api', async (orig) => ({
  ...(await orig<typeof import('../lib/api/workspace.api')>()),
  listMyTasks: vi.fn(), listProjectTasks: vi.fn(), updateMyTask: vi.fn(), getWorkspace: vi.fn(), getPreferences: vi.fn(), updatePreferences: vi.fn(),
}));
vi.mock('../components/workspace/TaskFormModal', () => ({
  TaskFormModal: ({ open, task, defaults }: { open: boolean; task?: UserTask | null; defaults?: { kind: string; pinned?: boolean } }) =>
    open ? <div role="dialog">{task ? `Edit ${task.title}` : `Create ${defaults?.kind}${defaults?.pinned ? ' pinned' : ''}`}</div> : null,
}));

const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

const task = (over: Partial<UserTask>): UserTask => ({
  id: 't', kind: 'task', title: 'Task', description: null, notes: null, dueDate: null, dueTime: null, priority: 'medium',
  status: 'todo', completedAt: null, projectId: null, projectName: null, linkedType: null, linkedId: null, createdAt: '', updatedAt: '',
  color: null, pinned: false, remindMinutes: null, repeatRule: null, steps: [], sourceUrl: null, mine: true, assigneeId: 'u1',
  assigneeName: null, assignedById: null, assignedByName: null, ...over,
}) as UserTask;

const tasks = [
  task({ id: 't1', title: 'Sign Debrishi letter', dueDate: yesterday, priority: 'high' }),
  task({ id: 't2', kind: 'reminder', title: 'Call IT about LiteLLM' }),
  task({ id: 't3', title: 'Old task', status: 'done' }),
  task({ id: 't4', title: 'Check MEP PQs', mine: false, assigneeName: 'Ali Hamad' }),
];

const rfi = {
  source: 'rfi', id: 'r1', projectId: 'p1', projectName: 'YBV', reference: 'RFI-012', title: 'Waterproofing detail', status: 'open',
  priority: null, dueDate: today, dueTime: null, relation: 'awaiting_response', score: 1, dueState: 'today', daysOverdue: 0, reason: '', nextAction: '',
} as RankedItem;

const workspace = { timezone: 'UTC', today, assigned: [rfi], awaitingReview: [], awaitingResponse: [rfi], dueToday: [], overdue: [], ownTasks: [], recentlyAssigned: [] } as WorkspaceResponse;

function renderPage(route = '/projects/my-tasks', path = '/projects/my-tasks') {
  return renderWithProviders(<MyTasksPage />, { route, path });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ws.getPreferences).mockResolvedValue({ timezone: 'UTC', clockFormat: '24h' } as never);
  vi.mocked(ws.listMyTasks).mockResolvedValue(tasks);
  vi.mocked(ws.getWorkspace).mockResolvedValue(workspace);
  vi.mocked(ws.updateMyTask).mockResolvedValue({} as never);
  vi.mocked(ws.listProjectTasks).mockResolvedValue([]);
  useAuthStore.setState({ user: { id: 'u1', email: 'u@x.co', companyId: 'c', companyRole: 'bim_coordinator', firstName: 'U', lastName: 'One', pendingApproval: false } as never });
});

const asRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'u1', email: 'u@x.co', companyId: 'c', companyRole, firstName: 'U', lastName: 'One', pendingApproval: false } as never });

describe('MyTasksPage', () => {
  it('opens on My Day with overdue own tasks and assigned records due today', async () => {
    renderPage();
    expect(await screen.findByText('Sign Debrishi letter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RFI-012 · Waterproofing detail' })).toHaveAttribute('href', '/projects/p1/rfis/r1');
    expect(screen.getByText('Overdue by 1 day')).toHaveClass('text-danger');
    expect(screen.queryByText('Call IT about LiteLLM')).not.toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'My Day · 2' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Assigned to me · 1' })).toBeInTheDocument();
  });

  it('ticks a task done from My Day', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Mark "Sign Debrishi letter" done'));
    await waitFor(() => expect(ws.updateMyTask).toHaveBeenCalledWith('t1', { status: 'done' }));
  });

  it('lists reminders, delegated and completed tasks in their tabs', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: /^Reminders/ }));
    expect(screen.getByText('Call IT about LiteLLM')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /^Delegated/ }));
    expect(screen.getByText(/assigned to Ali Hamad/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mark "Check MEP PQs" done')).toBeDisabled();
    await user.click(screen.getByRole('tab', { name: /^Completed/ }));
    const done = screen.getByLabelText('Mark "Old task" not done');
    expect(done).toBeChecked();
    await user.click(done);
    await waitFor(() => expect(ws.updateMyTask).toHaveBeenCalledWith('t3', { status: 'todo' }));
  });

  it('shows the assigned record relation and an empty Important list message', async () => {
    vi.mocked(ws.listMyTasks).mockResolvedValue([tasks[1]]);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: /^Assigned to me/ }));
    expect(screen.getByText(/waiting on your answer/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /^Important/ }));
    expect(await screen.findByText(/Nothing is marked important\./)).toBeInTheDocument();
  });

  it('opens the editor for a task and pins new tasks made on My Day', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Sign Debrishi letter' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Edit Sign Debrishi letter');
    await user.click(screen.getByRole('button', { name: 'Add reminder' }));
    expect(screen.getByText('Create reminder pinned')).toBeInTheDocument();
  });

  it('jumps to Personal when a task is linked and highlights it', async () => {
    renderPage('/projects/my-tasks?task=t1');
    expect(await screen.findByRole('tab', { name: /^Personal/ })).toHaveAttribute('aria-selected', 'true');
    expect((await screen.findByText('Sign Debrishi letter')).closest('li')).toHaveClass('bg-blueprint/10');
  });

  it('scopes to the project and can widen to all projects', async () => {
    const user = userEvent.setup();
    renderPage('/projects/p1/my-tasks', '/projects/:projectId/my-tasks');
    await screen.findByText('Sign Debrishi letter');
    expect(ws.getWorkspace).toHaveBeenCalledWith('p1');
    await user.click(screen.getByLabelText('All projects'));
    await waitFor(() => expect(ws.getWorkspace).toHaveBeenLastCalledWith(undefined));
  });

  it('reports a load failure', async () => {
    vi.mocked(ws.getWorkspace).mockRejectedValue(new Error('down'));
    renderPage();
    expect(await screen.findByText("Couldn't load everything. Some items may be missing.")).toBeInTheDocument();
  });

  it('Technical Manager and Super Admin get a Project tasks tab with every task, its assignee, status and last answer', async () => {
    const projectWide = [
      task({ id: 'p1', title: 'Confirm sleeve sizes', mine: false, assigneeName: 'Rahul K', assignedById: 'x', assignedByName: 'Ali Hamad', projectId: 'p1', projectName: 'YBV',
        status: 'blocked', lastUpdateMessage: 'Waiting for the MEP model.', lastUpdateBy: 'Rahul K' }),
    ];
    vi.mocked(ws.listProjectTasks).mockResolvedValue(projectWide);
    for (const role of ['technical_manager', 'super_admin']) {
      asRole(role);
      const user = userEvent.setup();
      const { unmount } = renderPage();
      await user.click(await screen.findByRole('tab', { name: /^Project tasks · 1/ }));
      expect(screen.getByText('Confirm sleeve sizes')).toBeInTheDocument();
      expect(screen.getByText(/assigned to Rahul K · from Ali Hamad/)).toBeInTheDocument();
      expect(screen.getByText('Rahul K: Waiting for the MEP model.')).toBeInTheDocument();
      expect(screen.getAllByText('Blocked').length).toBeGreaterThan(0);
      expect(screen.getByLabelText('Mark "Confirm sleeve sizes" done')).toBeDisabled();
      await user.click(screen.getByRole('button', { name: /Confirm sleeve sizes/ }));
      expect(screen.getByRole('dialog')).toHaveTextContent('Edit Confirm sleeve sizes');
      unmount();
    }
  });

  it('no other position gets the Project tasks tab or asks the server for it', async () => {
    asRole('engineering_manager');
    renderPage();
    await screen.findByText('Sign Debrishi letter');
    expect(screen.queryByRole('tab', { name: /^Project tasks/ })).not.toBeInTheDocument();
    expect(ws.listProjectTasks).not.toHaveBeenCalled();
  });
});
