import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Task delegation form: only positions that may assign see the picker, the picker lists the chosen project's people,
// and a task someone else gave you can only be worked (status, notes, steps), never rewritten or deleted.
const createMyTask = vi.fn(async (b: unknown) => b);
const updateMyTask = vi.fn(async (_id: string, b: unknown) => b);
vi.mock('../../lib/api/workspace.api', () => ({
  createMyTask: (b: unknown) => createMyTask(b),
  updateMyTask: (id: string, b: unknown) => updateMyTask(id, b),
  deleteMyTask: vi.fn(),
}));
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
  remindMinutes: null, repeatRule: null, steps: [], sourceUrl: null, mine: true, assigneeId: 'me', assigneeName: 'Moe A', assignedById: 'boss', assignedByName: 'Ammar D' };

describe('TaskFormModal delegation', () => {
  beforeEach(() => { createMyTask.mockClear(); updateMyTask.mockClear(); });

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

  it('a task assigned to you saves only status, notes and steps, and cannot be deleted', async () => {
    asRole('bim_coordinator');
    const user = userEvent.setup();
    wrap(<TaskFormModal open onClose={() => undefined} task={received as never} />);
    expect(screen.getByText(/Assigned to you by Ammar D/)).toBeTruthy();
    expect(screen.queryByLabelText('Assign to')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateMyTask).toHaveBeenCalled());
    expect(Object.keys(updateMyTask.mock.calls[0][1] as object).sort()).toEqual(['notes', 'status', 'steps']);
  });
});
