import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, configure } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SiteDrawingHubPage from './SiteDrawingHubPage';

// CI runs the web suite ~3x slower than a laptop; the default 1 s async wait is too tight there.
configure({ asyncUtilTimeout: 8000 });

const api = vi.hoisted(() => ({
  listSiteDrawings: vi.fn(), getSiteDrawingFilterOptions: vi.fn(), getSiteDrawingSourceHealth: vi.fn(), getSiteDrawingDashboardStats: vi.fn(),
  listOfflinePackages: vi.fn(), revalidateOfflinePackage: vi.fn(), listReviewQueue: vi.fn(),
}));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn().mockResolvedValue({ name: 'Yamm Beach Villas', code: 'YBV' }) }));
vi.mock('../../components/site-drawings/SiteDrawingPackageView', () => ({
  SiteDrawingPackageView: () => <div data-testid="package-view-stub">packages</div>,
}));

const drawing = { id: 'd1', drawingNumber: 'COL-001', drawingTitle: 'Column layout', discipline: 'ST', sourceProvider: 'aconex', currentWorkflowStatus: 'APPROVED', currentRevision: { revisionNumber: '00', documentClassification: 'CONSTRUCTION' } };

function renderHub() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/projects/p1/site-drawings']}>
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
    expect(await screen.findByRole('button', { name: 'Register a drawing' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import package' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export to Excel/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More drawing actions' })).toBeInTheDocument();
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
