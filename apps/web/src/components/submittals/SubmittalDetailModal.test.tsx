import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ updateSubmittal: vi.fn(), deleteSubmittal: vi.fn(), confirmDialog: vi.fn() }));
vi.mock('../../lib/api/submittals.api', () => ({ updateSubmittal: api.updateSubmittal, deleteSubmittal: api.deleteSubmittal }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: api.confirmDialog }));
vi.mock('../email/EmailComposerModal', () => ({
  EmailComposerModal: ({ open, prefill }: { open: boolean; prefill: { subject: string } }) => (open ? <div data-testid="composer">{prefill.subject}</div> : null),
}));
vi.mock('../email/EmailHistoryList', () => ({ EmailHistoryList: () => <div>history</div> }));
vi.mock('../risk/RiskIntelligenceSection', () => ({ InlineRiskAssessment: () => <div>risk</div> }));
import { SubmittalDetailModal } from './SubmittalDetailModal';

const base = {
  id: 's1', submittalNumber: 'SUB-007', title: 'Chiller shop drawings', status: 'submitted', priority: 'high',
  specSection: '23 64 00', revision: 'Rev B', description: 'Main plant room', createdByName: 'Ali Hamad',
  reviewComments: 'Earlier note', dueDate: '2026-12-31T00:00:00Z',
} as never;

function renderIt(submittal: unknown = base, onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><SubmittalDetailModal open onClose={onClose} projectId="p1" submittal={submittal as never} /></QueryClientProvider>);
  return onClose;
}

describe('SubmittalDetailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.updateSubmittal.mockResolvedValue({});
    api.deleteSubmittal.mockResolvedValue({});
  });

  it('renders nothing without a submittal', () => {
    const qc = new QueryClient();
    const { container } = render(<QueryClientProvider client={qc}><SubmittalDetailModal open onClose={() => {}} projectId="p1" submittal={null} /></QueryClientProvider>);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the submittal details, labels and prefilled comments', () => {
    renderIt();
    expect(screen.getByRole('heading', { name: 'SUB-007' })).toBeInTheDocument();
    expect(screen.getByText('Chiller shop drawings')).toBeInTheDocument();
    expect(screen.getByText('§23 64 00')).toBeInTheDocument();
    expect(screen.getByText('Rev B')).toBeInTheDocument();
    expect(screen.getByText('Submitted by Ali Hamad')).toBeInTheDocument();
    expect(screen.getByText('Reviewer Unassigned')).toBeInTheDocument();
    expect(screen.getByText('Due 31 Dec 2026')).toBeInTheDocument();
    expect(screen.getByLabelText('Review comments')).toHaveValue('Earlier note');
    expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
  });

  it('a review outcome sends the status with trimmed comments and closes', async () => {
    const onClose = renderIt();
    const box = screen.getByLabelText('Review comments');
    await userEvent.clear(box);
    await userEvent.type(box, '  Resubmit with valves  ');
    await userEvent.click(screen.getByRole('button', { name: 'Revise & Resubmit' }));
    await waitFor(() => expect(api.updateSubmittal).toHaveBeenCalledWith('p1', 's1', { status: 'revise_and_resubmit', reviewComments: 'Resubmit with valves' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('Start review moves to under_review without closing', async () => {
    const onClose = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Start review' }));
    await waitFor(() => expect(api.updateSubmittal).toHaveBeenCalledWith('p1', 's1', { status: 'under_review' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('disables the current outcome and hides Start review once reviewed', () => {
    renderIt({ ...(base as object), status: 'approved' });
    expect(screen.getByRole('button', { name: 'Approved' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rejected' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Start review' })).not.toBeInTheDocument();
  });

  it('shows the error when a review fails', async () => {
    api.updateSubmittal.mockRejectedValue(new Error('Locked'));
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByText('Locked')).toBeInTheDocument();
  });

  it('deletes only after confirmation', async () => {
    api.confirmDialog.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const onClose = renderIt();
    await userEvent.click(screen.getByRole('button', { name: /Delete/ }));
    expect(api.confirmDialog).toHaveBeenCalledWith('Delete this submittal?');
    expect(api.deleteSubmittal).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Delete/ }));
    await waitFor(() => expect(api.deleteSubmittal).toHaveBeenCalledWith('p1', 's1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('opens the email composer with the number and title as subject', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Email' }));
    expect(screen.getByTestId('composer')).toHaveTextContent('SUB-007: Chiller shop drawings');
  });
});
