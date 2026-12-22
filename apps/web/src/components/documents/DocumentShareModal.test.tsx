import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ createDocumentShare: vi.fn(), listDocumentShares: vi.fn(), revokeDocumentShare: vi.fn() }));
vi.mock('../../lib/api/documents.api', () => api);
import { DocumentShareModal } from './DocumentShareModal';

const DAY = 86400000;

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onClose = vi.fn();
  render(<QueryClientProvider client={qc}><DocumentShareModal projectId="p1" documentId="d1" documentTitle="GA Plan" onClose={onClose} /></QueryClientProvider>);
  return onClose;
}

describe('DocumentShareModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listDocumentShares.mockResolvedValue([]);
    api.createDocumentShare.mockResolvedValue({ shareUrl: 'https://m4os.com/s/abc' });
    api.revokeDocumentShare.mockResolvedValue({});
  });

  it('titles the dialog with the document and shows the empty list', async () => {
    renderIt();
    expect(screen.getByRole('heading', { name: 'Share "GA Plan"' })).toBeInTheDocument();
    expect(await screen.findByText('No share links generated yet.')).toBeInTheDocument();
    expect(screen.getByLabelText('Expires in (days)')).toHaveValue(14);
  });

  it('generates a link with the expiry and recipient, then copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderIt();
    const expiry = screen.getByLabelText('Expires in (days)');
    await userEvent.clear(expiry);
    await userEvent.type(expiry, '30');
    await userEvent.type(screen.getByLabelText(/Recipient email/), 'pm@client.com');
    await userEvent.click(screen.getByRole('button', { name: 'Generate link' }));
    await waitFor(() => expect(api.createDocumentShare).toHaveBeenCalledWith('p1', 'd1', { expiresInDays: 30, recipientEmail: 'pm@client.com' }));
    expect(await screen.findByDisplayValue('https://m4os.com/s/abc')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('https://m4os.com/s/abc');
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('omits an empty recipient and shows a create error', async () => {
    api.createDocumentShare.mockRejectedValue(new Error('Sharing disabled'));
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Generate link' }));
    await waitFor(() => expect(api.createDocumentShare).toHaveBeenCalledWith('p1', 'd1', { expiresInDays: 14, recipientEmail: undefined }));
    expect(await screen.findByText('Sharing disabled')).toBeInTheDocument();
  });

  it('lists links as Active, Expired or Revoked, and revokes only active ones', async () => {
    api.listDocumentShares.mockResolvedValue([
      { id: 's1', expiresAt: new Date(Date.now() + 5 * DAY).toISOString(), recipientEmail: 'a@client.com', revokedAt: null },
      { id: 's2', expiresAt: new Date(Date.now() - DAY).toISOString(), revokedAt: null },
      { id: 's3', expiresAt: new Date(Date.now() + DAY).toISOString(), revokedAt: '2026-01-01' },
    ]);
    renderIt();
    expect(await screen.findByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('Revoked')).toBeInTheDocument();
    expect(screen.getByText(/a@client.com · expires/)).toBeInTheDocument();
    const revoke = screen.getAllByRole('button', { name: 'Revoke' });
    expect(revoke).toHaveLength(1);
    await userEvent.click(revoke[0]);
    await waitFor(() => expect(api.revokeDocumentShare.mock.calls[0].slice(0, 3)).toEqual(['p1', 'd1', 's1']));
  });
});
