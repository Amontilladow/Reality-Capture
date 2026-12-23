import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import SubmittalsPage from './SubmittalsPage';
import * as subApi from '../../lib/api/submittals.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/submittals.api', () => ({ listSubmittals: vi.fn(), getSubmittalSummary: vi.fn(), bulkDeleteSubmittals: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getMembers: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/submittals/SubmittalFormModal', () => ({ SubmittalFormModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">New submittal form</div> : null) }));
vi.mock('../../components/submittals/SubmittalDetailModal', () => ({
  SubmittalDetailModal: ({ open, submittal }: { open: boolean; submittal: { title: string } | null }) => (open ? <div role="dialog">Submittal {submittal?.title}</div> : null),
}));

const rows = [
  { id: 's1', submittalNumber: 'SUB-001', title: 'Chiller shop drawing', specSection: '23 64 00', status: 'under_review', priority: 'high', assignedToName: 'Hashem', dueDate: '2020-01-01T00:00:00Z' },
  { id: 's2', submittalNumber: 'SUB-002', title: 'Tile sample', specSection: null, status: 'approved', priority: 'low' },
];

function table() {
  return screen.getByRole('table', { name: 'Submittals' });
}

function renderPage() {
  return renderWithProviders(<SubmittalsPage />, { route: '/projects/p1/submittals', path: '/projects/:projectId/submittals' });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(projectsApi.getMembers).mockResolvedValue([]);
  vi.mocked(subApi.getSubmittalSummary).mockResolvedValue({ total: 2, pending: 1, overdue: 1 } as never);
  vi.mocked(subApi.listSubmittals).mockResolvedValue({ data: rows, meta: undefined } as never);
});

describe('SubmittalsPage', () => {
  it('lists submittals with reviewer, status and overdue due dates', async () => {
    renderPage();
    await screen.findAllByText('Chiller shop drawing');
    const t = table();
    expect(within(t).getByText('Under review')).toBeInTheDocument();
    expect(within(t).getByText('Unassigned')).toBeInTheDocument();
    expect(within(t).getByText('01 Jan 2020')).toHaveClass('text-danger');
    expect(screen.getByText('1 overdue')).toHaveClass('text-danger');
    expect(subApi.listSubmittals).toHaveBeenCalledWith('p1', { page: 1, perPage: 100, status: undefined });
  });

  it('shows the empty state', async () => {
    vi.mocked(subApi.listSubmittals).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage();
    expect(await screen.findByText(/No submittals yet/)).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Chiller shop drawing');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Revise & Resubmit' }));
    await waitFor(() => expect(subApi.listSubmittals).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, status: 'revise_and_resubmit' }));
  });

  it('opens a submittal from its row', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Tile sample');
    await user.click(within(table()).getByText('Tile sample'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Submittal Tile sample');
  });

  it('opens the create form', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: '+ New submittal' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('New submittal form');
  });

  it('bulk-deletes selected submittals after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(subApi.bulkDeleteSubmittals).mockRejectedValue(new Error('Approved submittals cannot be deleted'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Select SUB-002'));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 1 submittal(s)? This cannot be undone.');
    await waitFor(() => expect(subApi.bulkDeleteSubmittals).toHaveBeenCalledWith('p1', ['s2']));
    expect(await screen.findByText('Approved submittals cannot be deleted')).toBeInTheDocument();
  });
});
