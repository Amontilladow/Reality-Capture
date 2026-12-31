import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, configure } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SiteDrawingHubPage from './SiteDrawingHubPage';

// CI runs the web suite ~3x slower than a laptop; the default 1 s async wait is too tight there.
configure({ asyncUtilTimeout: 8000 });

const api = vi.hoisted(() => ({
  listSiteDrawings: vi.fn(), getSiteDrawingFilterOptions: vi.fn(), getSiteDrawingSourceHealth: vi.fn(), getSiteDrawingDashboardStats: vi.fn(),
  listOfflinePackages: vi.fn(), revalidateOfflinePackage: vi.fn(), listReviewQueue: vi.fn(), getDocumentHubCounts: vi.fn(),
  getSiteDrawing: vi.fn(), listSiteDrawingRevisions: vi.fn(), getSiteDrawingNotifyMe: vi.fn(), getDocumentPermissions: vi.fn(),
}));
vi.mock('../../lib/api/project-contractors.api', () => ({
  listProjectContractors: vi.fn().mockResolvedValue([{ id: 'c1', name: 'Al Shams Contracting', partyType: 'main_contractor', isActive: true }]),
  createProjectContractor: vi.fn(),
}));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn().mockResolvedValue({ name: 'Yamm Beach Villas', code: 'YBV' }) }));
vi.mock('../../components/site-drawings/SiteDrawingPackageView', () => ({
  SiteDrawingPackageView: () => <div data-testid="package-view-stub">packages</div>,
}));

const drawing = { id: 'd1', drawingNumber: 'COL-001', drawingTitle: 'Column layout', discipline: 'ST', sourceProvider: 'aconex', currentWorkflowStatus: 'APPROVED', currentRevision: { revisionNumber: '00', documentClassification: 'CONSTRUCTION' } };

function renderHub(path = '/projects/p1/site-drawings') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/projects/:projectId/site-drawings" element={<SiteDrawingHubPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// User test 19 Dec 2026: the hub opens on the register (one dense row per
// drawing), with "By package" one tap away, and one primary action.
describe('Site Drawing Hub: register first, packages one tap away', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    api.listSiteDrawings.mockResolvedValue({ data: [drawing], meta: { total: 1 } });
    api.getSiteDrawingFilterOptions.mockResolvedValue({ disciplines: ['ST'], buildingsOrZones: [], floorsOrLevels: [], subcontractors: [] });
    api.getSiteDrawingSourceHealth.mockResolvedValue({ provider: 'internal', reachable: true });
    api.getSiteDrawingDashboardStats.mockResolvedValue(undefined);
    api.listOfflinePackages.mockResolvedValue([]);
    api.listReviewQueue.mockResolvedValue([]);
    api.getDocumentHubCounts.mockResolvedValue(undefined);
    api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
  });

  it('opens on the register, with its search, selection and the drawing rows', async () => {
    renderHub();
    expect((await screen.findAllByText('COL-001'))[0]).toBeInTheDocument();
    expect(screen.queryByTestId('package-view-stub')).not.toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0); // the table's selection column
    expect(screen.getByPlaceholderText('Search drawing number, title…')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Drawings' })).toBeInTheDocument(); // the phone register
    expect(api.listSiteDrawings).toHaveBeenCalled();
  });

  it('keeps one primary action and puts the rest under More', async () => {
    renderHub();
    expect(await screen.findByRole('button', { name: 'Import package' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register a drawing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export to Excel/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More drawing actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Register a drawing' })).toBeInTheDocument();
  });

  it.each([['/projects/p1/site-drawings?new=1'], ['/projects/p1/site-drawings?category=METHOD_STATEMENT&new=1']])('offers no action the server would refuse: %s', async (path) => {
    api.getDocumentPermissions.mockResolvedValue({ add: false, edit: false, editDetails: false, changeContractor: false, approve: false, delete: false });
    renderHub(path);
    await screen.findAllByText('COL-001');
    await vi.waitFor(() => expect(api.getDocumentPermissions).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'More drawing actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Export to Excel' })).toBeInTheDocument();
    for (const name of ['Import package', 'Register a drawing', 'Upload document', 'Organizations', 'Select drawings']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument(); // no bulk action, so nothing to select for
  });

  it.each([[true], [false]])('the selection bar offers status changes and deleting only to people who may: %s', async (may) => {
    api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: may, delete: may });
    renderHub();
    fireEvent.click(await screen.findByRole('button', { name: 'Select drawings' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select drawing COL-001' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit with consultant comments' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Delete selected' })).toHaveLength(may ? 1 : 0);
    expect(screen.queryAllByLabelText('Set status for selected drawings')).toHaveLength(may ? 1 : 0);
  });

  it('keeps the actions when the server cannot be asked', async () => {
    api.getDocumentPermissions.mockRejectedValue(new Error('offline'));
    renderHub();
    expect(await screen.findByRole('button', { name: 'Import package' })).toBeInTheDocument();
  });

  it('remembers "By package", and can switch back to the register', async () => {
    const first = renderHub();
    fireEvent.click(await screen.findByRole('tab', { name: 'By package' }));
    expect(await screen.findByTestId('package-view-stub')).toBeInTheDocument();
    expect(localStorage.getItem('m4os.siteDrawingHub.view.v2')).toBe('packages');
    first.unmount();
    renderHub();
    expect(await screen.findByTestId('package-view-stub')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Register' }));
    expect((await screen.findAllByText('COL-001'))[0]).toBeInTheDocument();
  });
});

// Projects Documents Hub, Phase 2: the same register, filtered by category and discipline from the tabs.
describe('Projects Documents Hub: category and discipline tabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    api.listSiteDrawings.mockResolvedValue({ data: [{ ...drawing, id: 'm1', drawingNumber: 'MS-CIV-001', drawingTitle: 'Excavation method', documentCategory: 'METHOD_STATEMENT', contractorName: 'Al Shams Contracting', submissionType: 'main_contractor' }], meta: { total: 1 } });
    api.getSiteDrawingFilterOptions.mockResolvedValue({ disciplines: [], buildingsOrZones: [], floorsOrLevels: [], subcontractors: [] });
    api.getSiteDrawingSourceHealth.mockResolvedValue({ provider: 'internal', reachable: true });
    api.getSiteDrawingDashboardStats.mockResolvedValue(undefined);
    api.listOfflinePackages.mockResolvedValue([]);
    api.listReviewQueue.mockResolvedValue([]);
    api.getDocumentHubCounts.mockResolvedValue(undefined);
    api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true });
  });

  it('opens on Site Drawings, named Projects Documents Hub, with the six category tabs', async () => {
    renderHub();
    expect(await screen.findByRole('heading', { name: 'Projects Documents Hub' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab', { name: /Site Drawings|Materials|Calculations|Method Statements/ })).toHaveLength(6);
    expect(screen.getByRole('tab', { name: /Site Drawings/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('a category from the address loads only that category, with its own upload button and no drawing-only tools', async () => {
    renderHub('/projects/p1/site-drawings?category=METHOD_STATEMENT&discipline=CIVIL');
    expect((await screen.findAllByText('MS-CIV-001'))[0]).toBeInTheDocument();
    expect(api.listSiteDrawings).toHaveBeenCalledWith('p1', expect.objectContaining({ documentCategory: 'METHOD_STATEMENT', disciplineTab: 'CIVIL' }));
    expect(await screen.findByRole('button', { name: 'Upload document' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'By package' })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search document number, title…')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Civil/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('changing the discipline tab filters the register', async () => {
    renderHub('/projects/p1/site-drawings?category=METHOD_STATEMENT');
    await screen.findAllByText('MS-CIV-001');
    fireEvent.click(screen.getByRole('tab', { name: /^MEP/ }));
    await vi.waitFor(() => expect(api.listSiteDrawings).toHaveBeenLastCalledWith('p1', expect.objectContaining({ documentCategory: 'METHOD_STATEMENT', disciplineTab: 'MEP' })));
  });

  it("a link to one document (as a notification sends) opens that document's category tab", async () => {
    api.getSiteDrawing.mockResolvedValue({ id: 'm1', drawingNumber: 'MS-CIV-001', drawingTitle: 'Excavation method', documentCategory: 'METHOD_STATEMENT', currentRevision: null });
    api.listSiteDrawingRevisions.mockResolvedValue([]);
    api.getSiteDrawingNotifyMe.mockResolvedValue({ notifying: true });
    renderHub('/projects/p1/site-drawings?drawing=m1');
    await vi.waitFor(() => expect(api.listSiteDrawings).toHaveBeenLastCalledWith('p1', expect.objectContaining({ documentCategory: 'METHOD_STATEMENT' })));
    expect(screen.getByRole('tab', { name: /Method Statements/ })).toHaveAttribute('aria-selected', 'true');
  });
});

