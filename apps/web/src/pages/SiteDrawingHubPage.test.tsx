import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SiteDrawingHubPage from './SiteDrawingHubPage';

// CI runs the web suite ~3x slower than a laptop; the default 1 s async wait is too tight there.
configure({ asyncUtilTimeout: 8000 });

const api = vi.hoisted(() => ({
  listSiteDrawings: vi.fn(), getSiteDrawingFilterOptions: vi.fn(), getSiteDrawingSourceHealth: vi.fn(), getSiteDrawingDashboardStats: vi.fn(),
  listOfflinePackages: vi.fn(), revalidateOfflinePackage: vi.fn(), listReviewQueue: vi.fn(),
}));
vi.mock('../lib/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../lib/site-drawings.api')>()), ...api }));
vi.mock('../lib/projects.api', () => ({ getProject: vi.fn().mockResolvedValue({ name: 'Yamm Beach Villas', code: 'YBV' }) }));
vi.mock('../components/site-drawings/SiteDrawingPackageView', () => ({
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

describe('Site Drawing Hub: package view with the original flat view retained', () => {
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

  it('opens on the package view and does not fetch the flat register until asked', async () => {
    renderHub();
    expect(await screen.findByTestId('package-view-stub')).toBeInTheDocument();
    expect(api.listSiteDrawings).not.toHaveBeenCalled();
  });

  it('"All drawings" shows the original flat register exactly as before, including its select/bulk controls', async () => {
    renderHub();
    fireEvent.click(await screen.findByRole('button', { name: 'All drawings' }));
    expect((await screen.findAllByText('COL-001'))[0]).toBeInTheDocument();
    expect(screen.queryByTestId('package-view-stub')).not.toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0); // the flat table's selection column
    expect(screen.getByPlaceholderText('Search drawing number, title…')).toBeInTheDocument();
    expect(api.listSiteDrawings).toHaveBeenCalled();
  });

  it('remembers the chosen view, and can switch back', async () => {
    const first = renderHub();
    fireEvent.click(await screen.findByRole('button', { name: 'All drawings' }));
    expect((await screen.findAllByText('COL-001')).length).toBeGreaterThan(0);
    expect(localStorage.getItem('m4os.siteDrawingHub.view')).toBe('flat');
    first.unmount();
    renderHub();
    expect((await screen.findAllByText('COL-001'))[0]).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Packages' }));
    await waitFor(() => expect(screen.getByTestId('package-view-stub')).toBeInTheDocument());
  });
});
