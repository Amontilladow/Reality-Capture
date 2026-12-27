import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RfiActionBar } from './RfiActionBar';
import * as rfisApi from '../../../lib/api/rfis.api';
import * as client from '../../../lib/api/client';
import type { RfiPermissions } from './rfi-permissions';

vi.mock('../../../lib/api/rfis.api', () => ({
  submitRfi: vi.fn(), requestClarification: vi.fn(), closeRfi: vi.fn(),
  submitRfiForReview: vi.fn(), decideRfiReview: vi.fn(),
}));
vi.mock('../../../lib/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../lib/api/client')>()),
  apiDownload: vi.fn(),
}));

const none = {
  canSubmit: false, canRequestClarification: false, canRespond: false, canClose: false,
  canSubmitForReview: false, canDecideReview: false,
};
const rfi = { id: 'r1', rfiNumber: 'P-RFI-001' } as never;

function renderBar(permissions: Partial<RfiPermissions>, extra: { answerDraft?: string; onRespond?: () => void } = {}) {
  const onChanged = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <RfiActionBar
        projectId="p1" rfi={rfi} permissions={{ ...none, ...permissions }}
        answerDraft={extra.answerDraft ?? ''} onRespond={extra.onRespond ?? vi.fn()} respondPending={false}
        onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { onChanged };
}

describe('RfiActionBar', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows only the exports when no transition is allowed', () => {
    renderBar({});
    expect(screen.queryByRole('button', { name: /submit|respond|close rfi|reopen/i })).toBeNull();
    expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument();
  });

  // The owner's rule: a closed RFI can never be reopened, so no permission
  // set brings back a Reopen button.
  it('never offers Reopen, whatever else is allowed', () => {
    renderBar({ canSubmit: true, canRequestClarification: true, canRespond: true, canClose: true, canSubmitForReview: true, canDecideReview: true });
    expect(screen.queryByRole('button', { name: /reopen/i })).toBeNull();
    expect(screen.getByRole('button', { name: /close rfi/i })).toBeInTheDocument();
  });

  it('submits and refreshes the page data', async () => {
    vi.mocked(rfisApi.submitRfi).mockResolvedValue({} as never);
    const { onChanged } = renderBar({ canSubmit: true });
    fireEvent.click(screen.getByRole('button', { name: /^submit$/i }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(rfisApi.submitRfi).toHaveBeenCalledWith('p1', 'r1');
  });

  it('needs a reason before requesting clarification and sends it trimmed', async () => {
    vi.mocked(rfisApi.requestClarification).mockResolvedValue({} as never);
    renderBar({ canRequestClarification: true });
    fireEvent.click(screen.getByRole('button', { name: /request clarification/i }));
    const send = screen.getByRole('button', { name: /^send$/i });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Reason…'), { target: { value: '  which grid?  ' } });
    fireEvent.click(send);
    await waitFor(() => expect(rfisApi.requestClarification).toHaveBeenCalledWith('p1', 'r1', 'which grid?'));
  });

  it('keeps Respond disabled until the answer has text', () => {
    const onRespond = vi.fn();
    renderBar({ canRespond: true }, { answerDraft: '<p></p>', onRespond });
    expect(screen.getByRole('button', { name: /respond/i })).toBeDisabled();
  });

  it('requires the closing organization before closing, then sends it', async () => {
    vi.mocked(rfisApi.closeRfi).mockResolvedValue({} as never);
    renderBar({ canClose: true });
    const close = screen.getByRole('button', { name: /close rfi/i });
    expect(close).toBeDisabled();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Closing organization' }));
    await user.click(screen.getByRole('option', { name: 'Client' }));
    fireEvent.click(close);
    await waitFor(() => expect(rfisApi.closeRfi).toHaveBeenCalledWith('p1', 'r1', { organizationSlot: 'client' }));
  });

  it('sends a review back only with a reason', async () => {
    vi.mocked(rfisApi.decideRfiReview).mockResolvedValue({} as never);
    renderBar({ canDecideReview: true });
    fireEvent.click(screen.getByRole('button', { name: /reject/i }));
    fireEvent.change(screen.getByPlaceholderText('Reason for rejection…'), { target: { value: 'Missing calc' } });
    fireEvent.click(screen.getByRole('button', { name: /send back/i }));
    await waitFor(() => expect(rfisApi.decideRfiReview).toHaveBeenCalledWith('p1', 'r1', { decision: 'rejected', comment: 'Missing calc' }));
  });

  it('shows the server export warnings after an XLS download', async () => {
    vi.mocked(client.apiDownload).mockResolvedValue({
      'x-export-warnings': encodeURIComponent(JSON.stringify(['No company logo uploaded.'])),
    } as never);
    renderBar({});
    fireEvent.click(screen.getByRole('button', { name: /download xls/i }));
    expect(await screen.findByText('No company logo uploaded.')).toBeInTheDocument();
    expect(client.apiDownload).toHaveBeenCalledWith('/projects/p1/rfis/r1/xls', 'P-RFI-001.xlsx');
  });
});
