import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DocumentUploadModal } from './DocumentUploadModal';

const api = vi.hoisted(() => ({ uploadDocumentFile: vi.fn(), createDocument: vi.fn() }));
vi.mock('../../lib/api/documents.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/documents.api')>()), ...api }));

function renderIt(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><DocumentUploadModal open onClose={onClose} projectId="p1" /></QueryClientProvider>);
  return onClose;
}

describe('DocumentUploadModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.uploadDocumentFile.mockResolvedValue({ id: 'd1' });
    api.createDocument.mockResolvedValue({ id: 'd2' });
  });

  it('renders nothing when closed', () => {
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><DocumentUploadModal open={false} onClose={() => {}} projectId="p1" /></QueryClientProvider>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('requires a title before saving', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    expect(api.uploadDocumentFile).not.toHaveBeenCalled();
  });

  it('requires a file in file mode', async () => {
    renderIt();
    await userEvent.type(screen.getByLabelText('Title *'), 'Spec');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    expect(await screen.findByText('Choose a file to upload.')).toBeInTheDocument();
  });

  it('prefills the title from the picked file name and uploads with the metadata', async () => {
    const onClose = renderIt();
    const file = new File(['x'], 'GA-Plan-L1.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('File'), file);
    expect(screen.getByLabelText('Title *')).toHaveValue('GA-Plan-L1');
    expect(screen.getByText('Selected: GA-Plan-L1.pdf')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Revision'), 'C');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    await waitFor(() => expect(api.uploadDocumentFile).toHaveBeenCalled());
    expect(api.uploadDocumentFile).toHaveBeenCalledWith('p1', file, {
      title: 'GA-Plan-L1', docType: 'drawing', documentNumber: undefined, revision: 'C',
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('link mode requires a link, then creates a manual_link document with trimmed values', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Link an external doc' }));
    await userEvent.type(screen.getByLabelText('Title *'), '  Method statement  ');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    expect(await screen.findByText('Enter a link.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Link'), ' https://example.com/doc ');
    await userEvent.type(screen.getByLabelText('Document number'), 'MS-01');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    await waitFor(() => expect(api.createDocument).toHaveBeenCalled());
    expect(api.createDocument).toHaveBeenCalledWith('p1', {
      title: 'Method statement', docType: 'drawing', documentNumber: 'MS-01', revision: undefined,
      source: 'manual_link', externalUrl: 'https://example.com/doc',
    });
    expect(api.uploadDocumentFile).not.toHaveBeenCalled();
  });

  it('shows the API error message when the upload fails', async () => {
    api.createDocument.mockRejectedValue(new Error('Server said no'));
    const onClose = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Link an external doc' }));
    await userEvent.type(screen.getByLabelText('Title *'), 'X');
    await userEvent.type(screen.getByLabelText('Link'), 'https://a.b');
    await userEvent.click(screen.getByRole('button', { name: 'Add document' }));
    expect(await screen.findByText('Server said no')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Cancel resets and closes', async () => {
    const onClose = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
