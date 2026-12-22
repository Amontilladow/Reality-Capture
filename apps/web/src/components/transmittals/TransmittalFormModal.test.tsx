import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ createTransmittal: vi.fn() }));
vi.mock('../../lib/api/transmittals.api', () => api);
import { TransmittalFormModal } from './TransmittalFormModal';

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const onClose = vi.fn();
  render(<QueryClientProvider client={qc}><TransmittalFormModal open onClose={onClose} projectId="p1" /></QueryClientProvider>);
  return onClose;
}

const create = () => userEvent.click(screen.getByRole('button', { name: 'Create transmittal' }));

describe('TransmittalFormModal', () => {
  beforeEach(() => { vi.clearAllMocks(); api.createTransmittal.mockResolvedValue({}); });

  it('validates subject, recipient and items in order', async () => {
    renderIt();
    await create();
    expect(await screen.findByText('Subject is required.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Subject *'), 'Permit set');
    await create();
    expect(await screen.findByText('Recipient is required.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Recipient *'), 'Jane Doe');
    await create();
    expect(await screen.findByText('List what this transmittal contains.')).toBeInTheDocument();
    expect(api.createTransmittal).not.toHaveBeenCalled();
  });

  it('creates with trimmed values, chosen purpose and ISO due date, then closes', async () => {
    const onClose = renderIt();
    await userEvent.type(screen.getByLabelText('Subject *'), ' Permit set ');
    await userEvent.type(screen.getByLabelText('Recipient *'), ' Jane Doe ');
    await userEvent.type(screen.getByLabelText('Items included *'), 'A-101 Rev C');
    await userEvent.click(screen.getByLabelText('Purpose'));
    await userEvent.click(screen.getByRole('option', { name: 'For construction' }));
    await userEvent.type(screen.getByLabelText('Response due'), '2027-01-10');
    await create();
    await waitFor(() => expect(api.createTransmittal).toHaveBeenCalledWith('p1', {
      subject: 'Permit set', recipientName: 'Jane Doe', recipientCompany: undefined, purpose: 'for_construction',
      items: 'A-101 Rev C', notes: undefined, dueDate: new Date('2027-01-10').toISOString(),
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('defaults to For review and shows API errors', async () => {
    api.createTransmittal.mockRejectedValue(new Error('Number clash'));
    renderIt();
    expect(screen.getByLabelText('Purpose')).toHaveTextContent('For review');
    await userEvent.type(screen.getByLabelText('Subject *'), 'S');
    await userEvent.type(screen.getByLabelText('Recipient *'), 'R');
    await userEvent.type(screen.getByLabelText('Items included *'), 'I');
    await create();
    expect(await screen.findByText('Number clash')).toBeInTheDocument();
    expect(api.createTransmittal.mock.calls[0][1].purpose).toBe('for_review');
  });

  it('Cancel clears and closes', async () => {
    const onClose = renderIt();
    await userEvent.type(screen.getByLabelText('Subject *'), 'S');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByLabelText('Subject *')).toHaveValue('');
  });
});
