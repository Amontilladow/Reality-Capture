import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, configure } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SiteDrawingPackageSummary } from '@engineeringos/types';
import { emptyPackageReason } from '@engineeringos/types';
import { SiteDrawingPackageView, statusBreakdown } from './SiteDrawingPackageView';

// CI runs the web suite roughly 3x slower than a laptop, and testing-library's default 1 s wait for async
// queries is too tight there. Every async find in this file waits up to 8 s instead (a pass is still instant).
configure({ asyncUtilTimeout: 8000 });

const api = vi.hoisted(() => ({
  listSiteDrawingPackages: vi.fn(), listPackageDrawings: vi.fn(), listPackageCategories: vi.fn(),
  createPackageCategory: vi.fn(), setPackageDetails: vi.fn(),
}));
vi.mock('../../lib/site-drawing-packages.api', () => api);

const pkg = (over: Partial<SiteDrawingPackageSummary> = {}): SiteDrawingPackageSummary => ({
  key: 'b1', importBatchId: 'b1', name: 'Columns Package', nameIsDefault: true, drawingCount: 5, matchedCount: 5,
  uploadedByName: 'Sara Doc', uploadedAt: '2026-12-10T08:00:00Z', sourceSystem: 'aconex', batchStatus: 'COMPLETED', disciplines: ['ST'],
  overallStatus: 'APPROVED_WITH_COMMENTS', statusCounts: { APPROVED_WITH_COMMENTS: 5 }, ...over,
});
const drawing = (id: string, number: string, status: string) => ({
  id, drawingNumber: number, drawingTitle: `Title ${number}`, discipline: 'ST', currentWorkflowStatus: status,
  currentRevision: { revisionNumber: '00' },
});

function renderIt(onOpen = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><SiteDrawingPackageView projectId="p1" disciplines={['ST', 'AR']} onOpenDrawing={onOpen} /></QueryClientProvider>);
  return onOpen;
}

describe('SiteDrawingPackageView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listPackageCategories.mockResolvedValue([{ id: 'c1', name: 'Columns', groupName: 'Structural / Civil', sortOrder: 1 }]);
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg()], total: 1, metadataAvailable: true });
    api.listPackageDrawings.mockResolvedValue({ drawings: [], total: 0 });
  });

  it('shows name, drawing count, uploader, date and the single shared status', async () => {
    renderIt();
    const card = await screen.findByRole('region', { name: 'Package Columns Package' });
    expect(within(card).getByText('5 drawings')).toBeInTheDocument();
    expect(within(card).getByText(/Uploaded .* by Sara Doc/)).toBeInTheDocument();
    expect(within(card).getByText('Code B – Approved with comments')).toBeInTheDocument();
    expect(within(card).queryByText('Mixed status')).not.toBeInTheDocument();
  });

  it('shows Mixed status AND the count of every individual status, never only the overall badge', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({
      packages: [pkg({ overallStatus: 'MIXED', statusCounts: { APPROVED_WITH_COMMENTS: 3, UNDER_REVIEW: 1, REJECTED: 1 } })], total: 1, metadataAvailable: true,
    });
    renderIt();
    const card = await screen.findByRole('region', { name: 'Package Columns Package' });
    expect(within(card).getByText('Mixed status')).toBeInTheDocument();
    const breakdown = within(card).getByTestId('status-breakdown').textContent!;
    expect(breakdown).toContain('3 × Code B – Approved with comments');
    expect(breakdown).toContain('1 × Code UR – Under review');
    expect(breakdown).toContain('1 × Code D – Rejected');
  });

  it('expanding a package lists its drawings, each with its OWN status; clicking one opens it', async () => {
    api.listPackageDrawings.mockResolvedValue({
      drawings: [drawing('d1', 'COL-001', 'APPROVED_WITH_COMMENTS'), drawing('d2', 'COL-002', 'REJECTED')], total: 2,
    });
    const onOpen = renderIt();
    const card = await screen.findByRole('region', { name: 'Package Columns Package' });
    expect(api.listPackageDrawings).not.toHaveBeenCalled(); // drawings load only when expanded
    fireEvent.click(within(card).getByRole('button', { name: /Columns Package/ }));
    expect(await within(card).findByText('COL-001')).toBeInTheDocument();
    const rows = within(within(card).getByRole('list'));
    expect(rows.getByText('Code B – Approved with comments')).toBeInTheDocument();
    expect(rows.getByText('Code D – Rejected')).toBeInTheDocument();
    fireEvent.click(within(card).getByText('COL-002'));
    expect(onOpen).toHaveBeenCalledWith('d2');
    expect(api.listPackageDrawings).toHaveBeenCalledWith('p1', 'b1', expect.anything(), 1, 100);
  });

  it('says how many drawings match when a filter narrows a package', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg({ matchedCount: 2, overallStatus: 'MIXED', statusCounts: { APPROVED: 3, REJECTED: 2 } })], total: 1, metadataAvailable: true });
    renderIt();
    expect(await screen.findByText('2 of 5 drawings match')).toBeInTheDocument();
  });

  it('passes the search and filters to the server', async () => {
    renderIt();
    await screen.findByRole('region', { name: 'Package Columns Package' });
    await userEvent.type(screen.getByLabelText('Search packages and drawings'), 'col');
    await waitFor(() => expect(api.listSiteDrawingPackages).toHaveBeenLastCalledWith('p1', expect.objectContaining({ search: 'col' }), 1, 15));
    await userEvent.type(screen.getByLabelText('Revision'), 'B');
    await waitFor(() => expect(api.listSiteDrawingPackages).toHaveBeenLastCalledWith('p1', expect.objectContaining({ revision: 'B' }), 1, 15));
  });

  it('empty states are explained', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [], total: 0, metadataAvailable: true });
    renderIt();
    expect(await screen.findByText(/each upload becomes one package/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Revision'), 'Z');
    expect(await screen.findByText('No package matches the current filters.')).toBeInTheDocument();
  });

  it('names and categories can be edited only once they are available; saving sends just the label', async () => {
    api.setPackageDetails.mockResolvedValue({ name: 'L1 Columns', categoryId: 'c1' });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const name = await screen.findByLabelText('Package name');
    await userEvent.type(name, 'L1 Columns');
    fireEvent.click(await screen.findByRole('combobox', { name: 'Category' }));
    fireEvent.click(await screen.findByRole('option', { name: /Structural \/ Civil · Columns/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.setPackageDetails).toHaveBeenCalledWith('p1', 'b1', { name: 'L1 Columns', categoryId: 'c1' }));
  });

  it('before migration 128 there is no Edit button and no category filter, but packages still list', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg()], total: 1, metadataAvailable: false });
    api.listPackageCategories.mockResolvedValue([]);
    renderIt();
    await screen.findByRole('region', { name: 'Package Columns Package' });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Package category')).not.toBeInTheDocument();
  });

  it('an empty-status package (upload still processing) is labelled, not given an invented status', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg({ drawingCount: 0, matchedCount: 0, overallStatus: 'EMPTY', statusCounts: {}, batchStatus: 'PROCESSING', batchCounts: { fileCount: 3, createdCount: 0, revisionCount: 0, skippedCount: 0, errorCount: 0 } })], total: 1, metadataAvailable: true });
    renderIt();
    expect(await screen.findByText('No drawings yet')).toBeInTheDocument();
    expect(screen.getByTestId('empty-package-reason')).toHaveTextContent('still being processed');
    expect(screen.getByText('Import processing')).toBeInTheDocument();
  });
});

describe('statusBreakdown', () => {
  it('lists the largest group first and skips zero counts', () => {
    expect(statusBreakdown({ UNDER_REVIEW: 1, APPROVED: 4, REJECTED: 0 })).toBe('4 × Code A – Approved · 1 × Code UR – Under review');
  });
});

describe('emptyPackageReason', () => {
  const base = { drawingCount: 0, batchStatus: 'COMPLETED' };
  it('explains an upload that only added revisions to earlier drawings', () => {
    expect(emptyPackageReason({ ...base, batchCounts: { fileCount: 14, createdCount: 0, revisionCount: 14, skippedCount: 0, errorCount: 0 } }))
      .toContain('14 new revisions of drawings first registered in earlier uploads');
  });
  it('mentions skipped and failed files, and is silent when the package has drawings', () => {
    expect(emptyPackageReason({ ...base, batchCounts: { fileCount: 5, createdCount: 0, revisionCount: 0, skippedCount: 2, errorCount: 3 } })).toContain('2 files skipped');
    expect(emptyPackageReason({ drawingCount: 4, batchStatus: 'COMPLETED' })).toBeNull();
  });
});
