import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { useAuthStore } from '../../store/auth.store';
import QaqcListPage from './QaqcListPage';
import * as qaqcApi from '../../lib/api/qaqc-records.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/qaqc-records.api', () => ({ listQaqcRecords: vi.fn(), bulkDeleteQaqcRecords: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getMembers: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/qaqc/QaqcFormModal', () => ({
  QaqcFormModal: ({ open, recordType }: { open: boolean; recordType: string }) => (open ? <div role="dialog">Form for {recordType}</div> : null),
}));

const records = [
  { id: 'r1', recordNumber: 'NCR-001', subject: 'Honeycombing at column C4', status: 'open', priority: 'high', discipline: 'civil', assignedToName: 'Ali', dueDate: '2020-01-01T00:00:00Z' },
  { id: 'r2', recordNumber: 'NCR-002', subject: 'Wrong sleeve size', status: 'closed', priority: 'low' },
];

function setRole(companyRole: string) {
  useAuthStore.setState({ user: { id: 'u1', companyRole } as never });
}

function renderPage(type = 'ncr', query = '') {
  return renderWithProviders(<QaqcListPage />, {
    route: `/projects/p1/qaqc/${type}${query}`, path: '/projects/:projectId/qaqc/:recordType',
    extraRoutes: { '/projects/:projectId/qaqc/:recordType/:id': <div>Record detail</div> },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setRole('qaqc_engineer');
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(projectsApi.getMembers).mockResolvedValue([]);
  vi.mocked(qaqcApi.listQaqcRecords).mockResolvedValue({ data: records, meta: undefined } as never);
});

describe('QaqcListPage', () => {
  it('lists records for the record type and marks overdue ones', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Honeycombing at column C4')).toBeInTheDocument();
    expect(within(table).getByText('Unassigned')).toBeInTheDocument();
    expect(qaqcApi.listQaqcRecords).toHaveBeenCalledWith('p1', { recordType: 'ncr', page: 1, perPage: 100, status: undefined, priority: undefined, discipline: undefined });
    expect(screen.getByRole('heading', { name: 'NCR' })).toBeInTheDocument();
    const overdueCell = within(table).getAllByRole('row')[1].lastElementChild;
    expect(overdueCell).toHaveClass('text-danger');
  });

  it('shows the create action only to the issuing role for this type', async () => {
    const first = renderPage();
    expect(await screen.findByRole('button', { name: /New NCR/ })).toBeInTheDocument();
    first.unmount();
    setRole('construction_manager');
    renderPage();
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: /New NCR/ })).not.toBeInTheDocument();
  });

  it('opens the form from ?new=1 and navigates to a record on click', async () => {
    const user = userEvent.setup();
    renderPage('ncr', '?new=1');
    expect(screen.getByRole('dialog')).toHaveTextContent('Form for ncr');
    const table = await screen.findByRole('table');
    await user.click(within(table).getByText('Wrong sleeve size'));
    expect(await screen.findByText('Record detail')).toBeInTheDocument();
  });

  it('filters by priority and discipline', async () => {
    const user = userEvent.setup();
    renderPage('wir');
    await screen.findByRole('table');
    await user.click(screen.getByRole('combobox', { name: 'Priority' }));
    await user.click(await screen.findByRole('option', { name: 'High' }));
    await waitFor(() => expect(qaqcApi.listQaqcRecords).toHaveBeenLastCalledWith('p1', expect.objectContaining({ recordType: 'wir', priority: 'high' })));
    await user.click(screen.getByRole('combobox', { name: 'Discipline' }));
    await user.click(await screen.findByRole('option', { name: 'Mechanical' }));
    await waitFor(() => expect(qaqcApi.listQaqcRecords).toHaveBeenLastCalledWith('p1', expect.objectContaining({ priority: 'high', discipline: 'mechanical' })));
  });

  it('shows the empty state', async () => {
    vi.mocked(qaqcApi.listQaqcRecords).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage('sor');
    expect(await screen.findByText('No SORs yet.')).toBeInTheDocument();
  });

  it('lets only admins select and bulk-delete', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    expect(within(table).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('bulk-deletes for an admin and surfaces API errors', async () => {
    setRole('company_admin');
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(qaqcApi.bulkDeleteQaqcRecords).mockRejectedValue(new Error('Record is locked'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Select NCR-002'));
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 1 NCR(s)? This cannot be undone.');
    await waitFor(() => expect(qaqcApi.bulkDeleteQaqcRecords).toHaveBeenCalledWith('p1', ['r2']));
    expect(await screen.findByText('Record is locked')).toBeInTheDocument();
  });
});
