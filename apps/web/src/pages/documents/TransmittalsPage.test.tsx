import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import TransmittalsPage from './TransmittalsPage';
import * as trApi from '../../lib/api/transmittals.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/transmittals.api', () => ({ listTransmittals: vi.fn(), getTransmittalSummary: vi.fn(), bulkDeleteTransmittals: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/transmittals/TransmittalFormModal', () => ({ TransmittalFormModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">New transmittal form</div> : null) }));
vi.mock('../../components/transmittals/TransmittalDetailModal', () => ({
  TransmittalDetailModal: ({ open, transmittal }: { open: boolean; transmittal: { subject: string } | null }) => (open ? <div role="dialog">Transmittal {transmittal?.subject}</div> : null),
}));

const rows = [
  { id: 't1', transmittalNumber: 'TR-014', subject: 'IFC set rev C', recipientName: 'Hadi', recipientCompany: 'Aldar', purpose: 'for_construction', status: 'sent', sentDate: '2026-12-14T00:00:00Z' },
  { id: 't2', transmittalNumber: 'TR-015', subject: 'MEP PQs', recipientName: 'Osama', recipientCompany: null, purpose: 'for_review', status: 'draft' },
];

function renderPage() {
  return renderWithProviders(<TransmittalsPage />, { route: '/projects/p1/transmittals', path: '/projects/:projectId/transmittals' });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(trApi.getTransmittalSummary).mockResolvedValue({ total: 2, draft: 1, sent: 1, acknowledged: 0 } as never);
  vi.mocked(trApi.listTransmittals).mockResolvedValue({ data: rows, meta: undefined } as never);
});

describe('TransmittalsPage', () => {
  it('lists transmittals with recipient, purpose and sent date', async () => {
    renderPage();
    await screen.findAllByText('IFC set rev C');
    const t = screen.getByRole('table', { name: 'Transmittals' });
    expect(within(t).getByText('Hadi (Aldar)')).toBeInTheDocument();
    expect(within(t).getByText('For construction')).toBeInTheDocument();
    expect(within(t).getByText('14 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('1 draft')).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    vi.mocked(trApi.listTransmittals).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage();
    expect(await screen.findByText(/No transmittals yet/)).toBeInTheDocument();
  });

  it('filters by status and opens a transmittal', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('MEP PQs');
    await user.click(within(screen.getByRole('table', { name: 'Transmittals' })).getByText('MEP PQs'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Transmittal MEP PQs');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Acknowledged' }));
    await waitFor(() => expect(trApi.listTransmittals).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, status: 'acknowledged' }));
  });

  it('opens the new transmittal form', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: '+ New transmittal' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('New transmittal form');
  });

  it('bulk-deletes after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(trApi.bulkDeleteTransmittals).mockResolvedValue({ deleted: 1 } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Select TR-015'));
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 1 transmittal(s)? This cannot be undone.');
    await waitFor(() => expect(trApi.bulkDeleteTransmittals).toHaveBeenCalledWith('p1', ['t2']));
    await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
  });
});
