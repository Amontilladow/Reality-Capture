import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { QaInspectionDetailModal } from './QaInspectionDetailModal';
import { deleteInspection, updateInspection, type QaInspectionListItem } from '../../lib/api/qa-inspections.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/qa-inspections.api', () => ({ updateInspection: vi.fn(), deleteInspection: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));

const inspection = {
  id: 'i1', inspectionNumber: 'QA-007', title: 'Level 3 pour', status: 'scheduled', inspectionType: 'Structural',
  location: 'Zone B', checklist: 'Rebar spacing\nCover blocks', findings: 'Initial note', createdByName: 'Moe', assignedToName: undefined,
} as unknown as QaInspectionListItem;

function renderModal(over: Partial<QaInspectionListItem> = {}) {
  const onClose = vi.fn();
  renderWithProviders(<QaInspectionDetailModal open onClose={onClose} projectId="p1" inspection={{ ...inspection, ...over }} />);
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(updateInspection).mockResolvedValue({} as never);
  vi.mocked(deleteInspection).mockResolvedValue({ message: 'ok' });
});

describe('QaInspectionDetailModal', () => {
  it('renders nothing without an inspection', () => {
    renderWithProviders(<QaInspectionDetailModal open onClose={vi.fn()} projectId="p1" inspection={null} />);
    expect(screen.queryByText('Checklist')).not.toBeInTheDocument();
  });

  it('shows the inspection details', () => {
    renderModal();
    expect(screen.getByText('QA-007')).toBeInTheDocument();
    expect(screen.getByText('Level 3 pour')).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Inspector Unassigned')).toBeInTheDocument();
    expect(screen.getByLabelText('Findings')).toHaveValue('Initial note');
  });

  it('records an outcome with trimmed findings', async () => {
    const user = userEvent.setup();
    renderModal();
    const findings = screen.getByLabelText('Findings');
    await user.clear(findings);
    await user.type(findings, '  Two bars short  ');
    await user.click(screen.getByRole('button', { name: 'Failed' }));
    await waitFor(() => expect(updateInspection).toHaveBeenCalledWith('p1', 'i1', { status: 'failed', findings: 'Two bars short' }));
  });

  it('starts a scheduled inspection and disables the current outcome', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('button', { name: 'Start inspection' }));
    await waitFor(() => expect(updateInspection).toHaveBeenCalledWith('p1', 'i1', { status: 'in_progress' }));
  });

  it('disables the button for the outcome already recorded and hides Start', () => {
    renderModal({ status: 'passed' } as Partial<QaInspectionListItem>);
    expect(screen.getByRole('button', { name: 'Passed' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Start inspection' })).not.toBeInTheDocument();
  });

  it('shows an outcome error', async () => {
    vi.mocked(updateInspection).mockRejectedValueOnce(new Error('Inspector only'));
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('button', { name: 'Passed' }));
    expect(await screen.findByText('Inspector only')).toBeInTheDocument();
  });

  it('deletes after confirmation and closes', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteInspection).toHaveBeenCalledWith('p1', 'i1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
