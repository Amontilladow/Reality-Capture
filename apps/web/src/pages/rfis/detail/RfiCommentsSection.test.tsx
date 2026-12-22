import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RfiCommentsSection } from './RfiCommentsSection';
import * as rfisApi from '../../../lib/api/rfis.api';

vi.mock('../../../lib/api/rfis.api', () => ({
  getRfiComments: vi.fn(),
  addRfiComment: vi.fn(),
}));

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <RfiCommentsSection projectId="p1" rfiId="r1" />
    </QueryClientProvider>,
  );
}

describe('RfiCommentsSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says there are no comments yet and counts zero', async () => {
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
    expect(screen.getByText('Communication / Clarifications (0)')).toBeInTheDocument();
    expect(rfisApi.getRfiComments).toHaveBeenCalledWith('p1', 'r1');
  });

  it('lists comments with author, org tag and a fallback name', async () => {
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([
      { id: 'c1', userName: 'Rana', organizationSlot: 'pmc', body: 'Please confirm level', createdAt: '2026-12-01T10:00:00Z' },
      { id: 'c2', userName: null, body: 'Noted', createdAt: '2026-12-02T10:00:00Z' },
    ] as never);
    const { container } = renderSection();
    expect(await screen.findByText('Please confirm level')).toBeInTheDocument();
    expect(screen.getByText('Communication / Clarifications (2)')).toBeInTheDocument();
    expect(screen.getByText('Rana')).toBeInTheDocument();
    expect(container.querySelector('.badge')?.textContent).toBe('PMC');
    expect(screen.getByText('Someone')).toBeInTheDocument();
    expect(screen.queryByText('No comments yet.')).toBeNull();
  });

  it('keeps Send disabled for blank text and sends a trimmed comment without org tag', async () => {
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([]);
    vi.mocked(rfisApi.addRfiComment).mockResolvedValue({} as never);
    renderSection();
    const send = screen.getByRole('button', { name: /send/i });
    expect(send).toBeDisabled();
    const input = screen.getByPlaceholderText('Add a comment…');
    fireEvent.change(input, { target: { value: '   ' } });
    expect(send).toBeDisabled();
    fireEvent.change(input, { target: { value: '  see sketch  ' } });
    fireEvent.click(send);
    await waitFor(() => expect(rfisApi.addRfiComment).toHaveBeenCalledWith('p1', 'r1', { body: 'see sketch', organizationSlot: undefined }));
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('tags the comment with the chosen organization and sends on Enter', async () => {
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([]);
    vi.mocked(rfisApi.addRfiComment).mockResolvedValue({} as never);
    renderSection();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Comment as organization' }));
    await user.click(screen.getByRole('option', { name: 'Main Contractor' }));
    const input = screen.getByPlaceholderText('Add a comment…');
    fireEvent.change(input, { target: { value: 'Answered on site' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(rfisApi.addRfiComment).toHaveBeenCalledWith('p1', 'r1', { body: 'Answered on site', organizationSlot: 'main_contractor' }));
  });

  it('shows the error when sending fails', async () => {
    vi.mocked(rfisApi.getRfiComments).mockResolvedValue([]);
    vi.mocked(rfisApi.addRfiComment).mockRejectedValue(new Error('Not allowed'));
    renderSection();
    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
  });
});
