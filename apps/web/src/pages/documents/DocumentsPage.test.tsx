import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import DocumentsPage from './DocumentsPage';
import { getDocument, listDocuments } from '../../lib/api/documents.api';
import { getProject } from '../../lib/api/projects.api';

vi.mock('../../lib/api/documents.api', () => ({ getDocument: vi.fn(), listDocuments: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn() }));
vi.mock('../../components/documents/DocumentUploadModal', () => ({ DocumentUploadModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Upload document</div> : null) }));
vi.mock('../../components/documents/DocumentShareModal', () => ({
  DocumentShareModal: ({ documentTitle }: { documentTitle: string }) => <div role="dialog">Share {documentTitle}</div>,
}));
vi.mock('../../components/file-viewer/FileViewerModal', () => ({
  FileViewerModal: ({ source }: { source: { filename: string } | null }) => (source ? <div data-testid="viewer">Viewing {source.filename}</div> : null),
}));

const docs = [
  { id: 'd1', title: 'Method statement piling', docType: 'method_statement', documentNumber: 'MS-01', revision: 'B', source: 'internal', storageKey: 'k/ms.pdf', uploadedByName: 'Moe' },
  { id: 'd2', title: 'Aconex spec', docType: 'specification', source: 'aconex', externalUrl: 'https://aconex.test/doc/1' },
];

function table() {
  return screen.getAllByRole('table')[0];
}

function renderPage() {
  return renderWithProviders(<DocumentsPage />, { route: '/projects/p1/documents', path: '/projects/:projectId/documents' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(listDocuments).mockResolvedValue({ data: docs, meta: { total: 2, perPage: 100 } } as never);
});

describe('DocumentsPage', () => {
  it('lists documents with type, revision and source', async () => {
    renderPage();
    await screen.findAllByText('Method statement piling');
    const t = table();
    expect(within(t).getByText('Method statement')).toBeInTheDocument();
    expect(within(t).getByText('Uploaded')).toBeInTheDocument();
    expect(within(t).getByRole('link', { name: 'Aconex spec' })).toHaveAttribute('href', 'https://aconex.test/doc/1');
    expect(within(t).getAllByRole('button', { name: 'Share' })).toHaveLength(1);
    expect(screen.getByText('2 documents')).toBeInTheDocument();
    expect(listDocuments).toHaveBeenCalledWith('p1', { page: 1, perPage: 100, docType: undefined });
  });

  it('shows the empty state', async () => {
    vi.mocked(listDocuments).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage();
    expect(await screen.findByText(/No documents yet/)).toBeInTheDocument();
  });

  it('filters by document type', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Method statement piling');
    await user.click(screen.getByRole('combobox', { name: 'Document type' }));
    await user.click(await screen.findByRole('option', { name: 'Specification' }));
    await waitFor(() => expect(listDocuments).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, docType: 'specification' }));
  });

  it('opens an uploaded document in the viewer with its stored extension', async () => {
    vi.mocked(getDocument).mockResolvedValue({ id: 'd1', downloadUrl: 'https://s3/ms.pdf?sig', storageKey: 'k/ms.pdf' } as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Method statement piling');
    await user.click(within(table()).getByRole('button', { name: 'Method statement piling' }));
    expect(await screen.findByTestId('viewer')).toHaveTextContent('Viewing Method statement piling.pdf');
    expect(getDocument).toHaveBeenCalledWith('p1', 'd1');
  });

  it('explains when a document has no stored file or fails to load', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce({ id: 'd1' } as never).mockRejectedValueOnce(new Error('Access denied'));
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Method statement piling');
    await user.click(within(table()).getByRole('button', { name: 'Method statement piling' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This document has no stored file to open.');
    await user.click(within(table()).getByRole('button', { name: 'Method statement piling' }));
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
  });

  it('opens the share dialog for an uploaded document', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Method statement piling');
    await user.click(within(table()).getByRole('button', { name: 'Share' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Share Method statement piling');
  });

  it('opens the upload dialog', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: '+ Add document' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Upload document');
  });
});
