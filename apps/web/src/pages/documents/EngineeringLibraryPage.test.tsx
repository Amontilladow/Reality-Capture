import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const doc = (over: Record<string, unknown> = {}) => ({
  id: 'd1', title: 'Eurocode 2', description: null, tags: ['concrete'], categoryId: null, categoryName: 'Codes & Standards',
  originalFilename: 'ec2.pdf', mimeType: 'application/pdf', sizeBytes: 2048, currentVersion: 1, createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z', deletedAt: null, uploadedByName: 'Sara Khalil', ...over,
});
const state = { isOwner: false, docs: [doc()] };

vi.mock('../../lib/api/platform-owner.api', () => ({ getPlatformOwnerStatus: () => Promise.resolve({ isOwner: state.isOwner, engineeringToolsPublic: false }) }));
vi.mock('../../lib/api/library.api', () => ({
  listLibraryCategories: () => Promise.resolve([{ id: 'c1', slug: 'codes', name: 'Codes & Standards', sortOrder: 0, isSystem: true, documentCount: 1 }]),
  getLibraryUsage: () => Promise.resolve({ documents: 1, deletedDocuments: 0, bytesUsed: 2048, maxFileBytes: 200 * 1024 * 1024 }),
  listLibraryDocuments: () => Promise.resolve({ data: state.docs, meta: { page: 1, perPage: 25, total: state.docs.length, totalPages: 1 } }),
  getLibraryDocument: vi.fn(), getLibraryHistory: vi.fn(), createLibraryCategory: vi.fn(), deleteLibraryDocument: vi.fn(), restoreLibraryDocument: vi.fn(),
  eraseLibraryDocument: vi.fn(), updateLibraryDocument: vi.fn(), uploadLibraryDocument: vi.fn(), uploadLibraryVersion: vi.fn(), downloadLibraryDocument: vi.fn(),
}));

import EngineeringLibraryPage from './EngineeringLibraryPage';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><EngineeringLibraryPage /></MemoryRouter></QueryClientProvider>);
}

describe('EngineeringLibraryPage', () => {
  beforeEach(() => { state.isOwner = false; state.docs = [doc()]; });

  it('a project team member can add, download and rename, and is never offered delete or erase', async () => {
    renderPage();
    expect(await screen.findByText('Eurocode 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add to library/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    for (const name of ['Delete', 'Erase', 'Restore', '+ Category']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/show deleted/i)).not.toBeInTheDocument();
  });

  it('the Platform Owner additionally sees delete, and restore/erase on deleted documents', async () => {
    state.isOwner = true;
    state.docs = [doc(), doc({ id: 'd2', title: 'Old manual', deletedAt: '2026-12-02T00:00:00Z' })];
    renderPage();
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erase' })).toBeInTheDocument();
  });

  it('shows the file name unchanged next to a renamed title (rename never touches the original file)', async () => {
    renderPage();
    expect(await screen.findByText(/ec2\.pdf/)).toBeInTheDocument();
  });
});
