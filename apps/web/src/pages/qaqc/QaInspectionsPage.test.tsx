import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import QaInspectionsPage from './QaInspectionsPage';
import * as qaApi from '../../lib/api/qa-inspections.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/qa-inspections.api', () => ({ listInspections: vi.fn(), getQaSummary: vi.fn(), bulkDeleteInspections: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getMembers: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/qaqc/QaInspectionFormModal', () => ({
  QaInspectionFormModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Inspection form</div> : null),
}));
vi.mock('../../components/qaqc/QaInspectionDetailModal', () => ({
  QaInspectionDetailModal: ({ open, inspection }: { open: boolean; inspection: { title: string } | null }) => (open ? <div role="dialog">Detail: {inspection?.title}</div> : null),
}));

const rows = [
  { id: 'i1', inspectionNumber: 'QA-001', title: 'Level 3 pour', status: 'failed', inspectionType: 'Structural', location: 'Zone B', assignedToName: 'Rahul' },
  { id: 'i2', inspectionNumber: 'QA-002', title: 'Fire stopping', status: 'scheduled' },
];

function renderPage(route = '/projects/p1/qa') {
  return renderWithProviders(<QaInspectionsPage />, { route, path: '/projects/:projectId/qa' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'DIRS Refurb' } as never);
  vi.mocked(projectsApi.getMembers).mockResolvedValue([]);
  vi.mocked(qaApi.getQaSummary).mockResolvedValue({ total: 2, pending: 1, passed: 0, failed: 1 });
  vi.mocked(qaApi.listInspections).mockResolvedValue({ data: rows, meta: undefined } as never);
});

describe('QaInspectionsPage', () => {
  it('lists inspections with summary counts', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Level 3 pour')).toBeInTheDocument();
    expect(within(table).getByText('Rahul')).toBeInTheDocument();
    expect(within(table).getByText('Unassigned')).toBeInTheDocument();
    expect(screen.getByText('1 failed')).toHaveClass('text-danger');
    expect(await screen.findByText('DIRS Refurb')).toBeInTheDocument();
    expect(qaApi.listInspections).toHaveBeenCalledWith('p1', { page: 1, perPage: 100, status: undefined });
  });

  it('shows the empty state', async () => {
    vi.mocked(qaApi.listInspections).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage();
    expect(await screen.findByText(/No inspections yet/)).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Passed with exceptions' }));
    await waitFor(() => expect(qaApi.listInspections).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, status: 'passed_with_exceptions' }));
  });

  it('opens the detail for a clicked row and the form from ?new=1', async () => {
    const user = userEvent.setup();
    renderPage('/projects/p1/qa?new=1');
    expect(screen.getByRole('dialog')).toHaveTextContent('Inspection form');
    const table = await screen.findByRole('table');
    await user.click(within(table).getByText('Fire stopping'));
    expect(screen.getByText('Detail: Fire stopping')).toBeInTheDocument();
  });

  it('selects all and bulk-deletes after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(qaApi.bulkDeleteInspections).mockResolvedValue({ deleted: 2, failed: 0 });
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByRole('table');
    await user.click(within(table).getAllByRole('checkbox')[0]);
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 2 inspection(s)? This cannot be undone.');
    await waitFor(() => expect(qaApi.bulkDeleteInspections).toHaveBeenCalledWith('p1', ['i1', 'i2']));
    await waitFor(() => expect(screen.queryByText('2 selected')).not.toBeInTheDocument());
  });
});
