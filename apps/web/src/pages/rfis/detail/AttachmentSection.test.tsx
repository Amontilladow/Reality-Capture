import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AttachmentSection } from './AttachmentSection';
import * as rfisApi from '../../../lib/api/rfis.api';

vi.mock('../../../lib/api/rfis.api', () => ({
  uploadRfiAttachment: vi.fn(),
  deleteRfiAttachment: vi.fn(),
}));

const attachment = {
  id: 'a1', filename: 'sketch.pdf', sizeBytes: '2048', documentType: 'other', documentTypeOther: 'Markup',
  revision: 'B', uploadedByName: 'Nour', uploadedAt: '2026-12-01T10:00:00Z', attachmentReadUrl: 'https://x/sketch.pdf',
};

function renderSection(props: { kind?: 'query' | 'response'; attachments?: unknown[]; canUpload?: boolean } = {}) {
  const onChanged = vi.fn();
  const utils = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <AttachmentSection
        projectId="p1" rfiId="r1" kind={props.kind ?? 'query'}
        attachments={(props.attachments ?? []) as never} canUpload={props.canUpload ?? false} onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { ...utils, onChanged };
}

describe('AttachmentSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('titles the section by kind and says when nothing is attached', () => {
    const { rerender } = renderSection({ kind: 'query' });
    expect(screen.getByText('Query attachments')).toBeInTheDocument();
    expect(screen.getByText('No files attached yet.')).toBeInTheDocument();
    expect(screen.queryByText('Upload document')).toBeNull();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AttachmentSection projectId="p1" rfiId="r1" kind="response" attachments={[]} canUpload={false} onChanged={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Response attachments')).toBeInTheDocument();
  });

  it('lists an attachment with size, document type detail, revision and uploader', () => {
    renderSection({ attachments: [attachment] });
    expect(screen.getByRole('button', { name: 'sketch.pdf' })).toBeInTheDocument();
    expect(screen.getByText('(2.0 KB)')).toBeInTheDocument();
    expect(screen.getByText('Other (Markup)')).toBeInTheDocument();
    expect(screen.getByText('B')).toBeInTheDocument();
    expect(screen.getByText('Nour')).toBeInTheDocument();
    expect(screen.queryByTitle('Remove')).toBeNull();
  });

  it('shows plain text without a read URL and dashes for missing fields', () => {
    renderSection({ attachments: [{ ...attachment, attachmentReadUrl: undefined, documentType: undefined, revision: undefined, uploadedByName: undefined }] });
    expect(screen.queryByRole('button', { name: 'sketch.pdf' })).toBeNull();
    expect(screen.getByText('sketch.pdf')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(3);
  });

  it('removes an attachment and refreshes', async () => {
    vi.mocked(rfisApi.deleteRfiAttachment).mockResolvedValue(undefined as never);
    const { onChanged } = renderSection({ attachments: [attachment], canUpload: true });
    fireEvent.click(screen.getByTitle('Remove'));
    await waitFor(() => expect(rfisApi.deleteRfiAttachment).toHaveBeenCalledWith('p1', 'r1', 'a1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('uploads with the kind and the chosen document type', async () => {
    vi.mocked(rfisApi.uploadRfiAttachment).mockResolvedValue({} as never);
    const { container, onChanged } = renderSection({ kind: 'response', canUpload: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Document type' }));
    await user.click(screen.getByRole('option', { name: 'Drawing' }));
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.change(container.querySelector('input[type="file"]:not([capture])') as HTMLInputElement, { target: { files: [file] } });
    await waitFor(() => expect(rfisApi.uploadRfiAttachment).toHaveBeenCalledWith('p1', 'r1', file, { kind: 'response', documentType: 'drawing' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('defaults the document type to "other" and shows the upload error', async () => {
    vi.mocked(rfisApi.uploadRfiAttachment).mockRejectedValue(new Error('File too big'));
    const { container } = renderSection({ canUpload: true });
    const file = new File(['x'], 'a.pdf');
    fireEvent.change(container.querySelector('input[type="file"]:not([capture])') as HTMLInputElement, { target: { files: [file] } });
    expect(await screen.findByText('File too big')).toBeInTheDocument();
    expect(rfisApi.uploadRfiAttachment).toHaveBeenCalledWith('p1', 'r1', file, { kind: 'query', documentType: 'other' });
  });
});
