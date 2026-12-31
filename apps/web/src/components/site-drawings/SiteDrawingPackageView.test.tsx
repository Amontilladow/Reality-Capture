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
// Multi-step userEvent flows took just over the 5 s default on a slow CI runner (5.1 s); give these specs headroom.
vi.setConfig({ testTimeout: 20000 });

const api = vi.hoisted(() => ({
  listSiteDrawingPackages: vi.fn(), listPackageDrawings: vi.fn(), listPackageCategories: vi.fn(),
  createPackageCategory: vi.fn(), setPackageDetails: vi.fn(), previewBulkStatus: vi.fn(), applyBulkStatus: vi.fn(),
}));
vi.mock('../../lib/api/site-drawing-packages.api', () => api);
const getDocumentPermissions = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), getDocumentPermissions }));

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
    getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
    api.listPackageCategories.mockResolvedValue([{ id: 'c1', name: 'Columns', groupName: 'Structural / Civil', sortOrder: 1 }]);
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg()], total: 1, metadataAvailable: true });
    api.listPackageDrawings.mockResolvedValue({ drawings: [], total: 0 });
  });

  it('offers no selecting or editing to someone who may do neither', async () => {
    getDocumentPermissions.mockResolvedValue({ add: false, edit: false, editDetails: false, changeContractor: false, approve: false, delete: false });
    api.listPackageDrawings.mockResolvedValue({ drawings: [drawing('d1', 'COL-001', 'APPROVED')], total: 1 });
    renderIt();
    const card = await screen.findByRole('region', { name: 'Package Columns Package' });
    await userEvent.click(within(card).getByRole('button', { expanded: false }));
    expect(await within(card).findByText('COL-001')).toBeInTheDocument();
    expect(within(card).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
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

  // The search box settles 300 ms after the page opens. It used to replace the
  // filters then even with nothing typed, which reloaded the packages and left
  // a package opened in that window stuck on "Loading drawings…" (seen in CI).
  it('a package opened before the search box settles stays open and loads', async () => {
    api.listPackageDrawings.mockResolvedValue({ drawings: [drawing('d1', 'COL-001', 'APPROVED')], total: 1 });
    renderIt();
    const card = await screen.findByRole('region', { name: 'Package Columns Package' });
    fireEvent.click(within(card).getByRole('button', { name: /Columns Package/ }));
    await new Promise((r) => setTimeout(r, 400));
    expect(await within(card).findByText('COL-001')).toBeInTheDocument();
    expect(api.listSiteDrawingPackages).toHaveBeenCalledTimes(1);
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

describe('SiteDrawingPackageView bulk selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
    api.listPackageCategories.mockResolvedValue([]);
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg()], total: 1, metadataAvailable: false });
    api.listPackageDrawings.mockResolvedValue({ drawings: [drawing('d1', 'COL-001', 'UNDER_REVIEW'), drawing('d2', 'COL-002', 'UNDER_REVIEW')], total: 2 });
    api.previewBulkStatus.mockResolvedValue({
      operationId: 'op', targetStatus: 'APPROVED', mode: 'ALL_OR_NOTHING', dryRun: true, applied: false,
      counts: { requested: 1, updated: 0, wouldUpdate: 1, unchanged: 0, excluded: 0 }, drawings: [{ drawingId: 'd1', drawingNumber: 'COL-001', outcome: 'WOULD_UPDATE' }],
    });
  });

  it('selecting a drawing shows the bulk bar; choosing a status opens a preview for exactly the selected drawing', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /Columns Package/ }));
    fireEvent.click(await screen.findByLabelText('Select drawing COL-001'));
    expect(screen.getByTestId('package-bulk-bar')).toHaveTextContent('1 drawing selected');
    await userEvent.click(screen.getByRole('combobox', { name: 'Set status for selected packages and drawings' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Code A – Approved' }));
    await waitFor(() => expect(api.previewBulkStatus).toHaveBeenCalledWith('p1', { drawingIds: ['d1'], packageKeys: [], workflowStatus: 'APPROVED' }));
    expect(api.applyBulkStatus).not.toHaveBeenCalled();
  });

  it('selecting a whole package sends its key (all drawings, including other pages) and ticks its rows', async () => {
    renderIt();
    fireEvent.click(await screen.findByLabelText(/Select all 5 drawings in package Columns Package/));
    expect(screen.getByTestId('package-bulk-bar')).toHaveTextContent('1 package selected');
    fireEvent.click(screen.getByRole('button', { name: /Columns Package/ }));
    const row = await screen.findByLabelText('Select drawing COL-002');
    expect(row).toBeChecked();
    expect(row).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Set status for selected packages and drawings' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Code A – Approved' }));
    await waitFor(() => expect(api.previewBulkStatus).toHaveBeenCalledWith('p1', { drawingIds: [], packageKeys: ['b1'], workflowStatus: 'APPROVED' }));
  });

  it('an empty package offers no selection box', async () => {
    api.listSiteDrawingPackages.mockResolvedValue({ packages: [pkg({ drawingCount: 0, matchedCount: 0, overallStatus: 'EMPTY', statusCounts: {} })], total: 1, metadataAvailable: false });
    renderIt();
    await screen.findByRole('region', { name: 'Package Columns Package' });
    expect(screen.queryByLabelText(/Select all/)).not.toBeInTheDocument();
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
