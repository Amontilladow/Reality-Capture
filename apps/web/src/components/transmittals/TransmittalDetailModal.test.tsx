import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { TransmittalDetailModal } from './TransmittalDetailModal';
import { deleteTransmittal, updateTransmittal, type TransmittalListItem } from '../../lib/api/transmittals.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/transmittals.api', () => ({ updateTransmittal: vi.fn(), deleteTransmittal: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));

const base = {
  id: 't1', transmittalNumber: 'TR-014', subject: 'IFC set rev C', recipientName: 'Hadi', recipientCompany: 'Aldar',
  purpose: 'for_construction', status: 'draft', items: 'A-101 rev C\nA-102 rev C', notes: 'Hard copies to follow', createdByName: 'Moe',
  dueDate: '2027-01-05T00:00:00Z',
} as unknown as TransmittalListItem;

function renderModal(over: Partial<TransmittalListItem> = {}) {
  const onClose = vi.fn();
  renderWithProviders(<TransmittalDetailModal open onClose={onClose} projectId="p1" transmittal={{ ...base, ...over }} />);
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(updateTransmittal).mockResolvedValue({} as never);
  vi.mocked(deleteTransmittal).mockResolvedValue({} as never);
});

describe('TransmittalDetailModal', () => {
  it('renders nothing without a transmittal', () => {
    renderWithProviders(<TransmittalDetailModal open onClose={vi.fn()} projectId="p1" transmittal={null} />);
    expect(screen.queryByText('Items included')).not.toBeInTheDocument();
  });

  it('shows the transmittal details', () => {
    renderModal();
    expect(screen.getByText('TR-014')).toBeInTheDocument();
    expect(screen.getByText('To Hadi (Aldar)')).toBeInTheDocument();
    expect(screen.getByText('From Moe')).toBeInTheDocument();
    expect(screen.getByText('Response due 05 Jan 2027')).toBeInTheDocument();
    expect(screen.getByText('Hard copies to follow')).toBeInTheDocument();
    expect(screen.getByText('For construction')).toBeInTheDocument();
  });

  it('moves a draft to sent', async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.queryByRole('button', { name: 'Mark as acknowledged' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as sent' }));
    await waitFor(() => expect(updateTransmittal).toHaveBeenCalledWith('p1', 't1', { status: 'sent' }));
  });

  it('acknowledges a sent transmittal and shows status errors', async () => {
    vi.mocked(updateTransmittal).mockRejectedValueOnce(new Error('Only the recipient can acknowledge'));
    const user = userEvent.setup();
    renderModal({ status: 'sent' } as Partial<TransmittalListItem>);
    await user.click(screen.getByRole('button', { name: 'Mark as acknowledged' }));
    expect(await screen.findByText('Only the recipient can acknowledge')).toBeInTheDocument();
    expect(updateTransmittal).toHaveBeenCalledWith('p1', 't1', { status: 'acknowledged' });
  });

  it('hides Void on a void transmittal', () => {
    renderModal({ status: 'void' } as Partial<TransmittalListItem>);
    expect(screen.queryByRole('button', { name: 'Void' })).not.toBeInTheDocument();
  });

  it('deletes after confirmation and closes', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete this transmittal?');
    await waitFor(() => expect(deleteTransmittal).toHaveBeenCalledWith('p1', 't1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
