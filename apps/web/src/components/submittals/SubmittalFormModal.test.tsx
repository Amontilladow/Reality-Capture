import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ createSubmittal: vi.fn() }));
vi.mock('../../lib/api/submittals.api', () => api);
import { SubmittalFormModal } from './SubmittalFormModal';

const members = [
  { userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@x.com' },
  { userId: 'u2', firstName: '', lastName: '', email: 'qa@x.com' },
] as never;

function renderIt(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><SubmittalFormModal open onClose={onClose} projectId="p1" members={members} /></QueryClientProvider>);
  return onClose;
}

describe('SubmittalFormModal', () => {
  beforeEach(() => { vi.clearAllMocks(); api.createSubmittal.mockResolvedValue({ id: 's1' }); });

  it('requires a title', async () => {
    const onClose = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Create submittal' }));
    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    expect(api.createSubmittal).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('creates with only the filled fields, default medium priority, and closes', async () => {
    const onClose = renderIt();
    await userEvent.type(screen.getByLabelText('Title *'), '  Curtain wall shop drawings ');
    await userEvent.type(screen.getByLabelText('Spec section'), '08 44 00');
    await userEvent.click(screen.getByRole('button', { name: 'Create submittal' }));
    await waitFor(() => expect(api.createSubmittal).toHaveBeenCalled());
    expect(api.createSubmittal).toHaveBeenCalledWith('p1', {
      title: 'Curtain wall shop drawings', specSection: '08 44 00', description: undefined, priority: 'medium',
      discipline: undefined, revision: undefined, assignedTo: undefined, dueDate: undefined,
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('lists members by name or email and sends the reviewer and due date as ISO', async () => {
    renderIt();
    await userEvent.type(screen.getByLabelText('Title *'), 'Pumps');
    await userEvent.click(screen.getByLabelText('Reviewer'));
    expect(screen.getByRole('option', { name: 'qa@x.com' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Ali Hamad' }));
    await userEvent.type(screen.getByLabelText('Due date'), '2026-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Create submittal' }));
    await waitFor(() => expect(api.createSubmittal).toHaveBeenCalled());
    const body = api.createSubmittal.mock.calls[0][1];
    expect(body.assignedTo).toBe('u1');
    expect(body.dueDate).toBe(new Date('2026-12-31').toISOString());
  });

  it('shows an API error', async () => {
    api.createSubmittal.mockRejectedValue(new Error('Duplicate number'));
    renderIt();
    await userEvent.type(screen.getByLabelText('Title *'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Create submittal' }));
    expect(await screen.findByText('Duplicate number')).toBeInTheDocument();
  });

  it('Cancel clears the form and closes', async () => {
    const onClose = renderIt();
    await userEvent.type(screen.getByLabelText('Title *'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByLabelText('Title *')).toHaveValue('');
  });
});
