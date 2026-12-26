import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProjectDetail from './ProjectDetail';
import * as projectsApi from '../../lib/api/projects.api';
import * as capturesApi from '../../lib/api/captures.api';
import { useAuthStore } from '../../store/auth.store';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
  prefs: { perspective: 'engineer' as 'engineer' | 'management', hour12: false, update: (() => {}) as (p: unknown) => void },
}));
vi.mock('../../lib/api/projects.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/captures.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/issues.api', () => ({ getIssueSummary: vi.fn().mockResolvedValue({ closedThisWeek: 3 }) }));
vi.mock('../../lib/api/workspace.api', () => ({ getCommandCenter: vi.fn().mockResolvedValue({ project: { lastUpdatedAt: null } }) }));
vi.mock('../../components/command-center/hooks', () => ({ usePreferences: () => h.prefs }));
vi.mock('../../components/overview/useProjectBriefing', () => ({ useProjectBriefing: () => ({ conclusion: 'All clear', bimModels: [] }) }));
vi.mock('../../components/overview/overview-data', () => ({ useRecentActivity: () => ({ entries: [] }), bimSummary: () => 'No models' }));
vi.mock('../../components/overview/ProjectDashboard', () => ({ RecentActivityList: () => null, BimProcessing: () => null }));
vi.mock('../../components/overview/ExecutiveBriefing', () => ({
  BriefingBanner: () => <div>briefing banner</div>,
  RiskIndexCard: (p: { closedThisWeek?: number }) => <div>risk index closed={String(p.closedThisWeek)}</div>,
}));
vi.mock('../../components/command-center/WelcomePanel', () => ({ WelcomePanel: (p: { subtitle: string }) => <div>{p.subtitle}</div> }));
vi.mock('../../components/command-center/StickyNotes', () => ({ StickyNotes: () => null }));
vi.mock('../../components/command-center/TodaysPriorities', () => ({ TodaysPriorities: () => <div>todays priorities</div> }));
vi.mock('../../components/command-center/KpiSnapshot', () => ({ KpiSnapshot: () => <div>kpi snapshot</div> }));
vi.mock('../../components/command-center/AttentionCenter', async () => {
  const { forwardRef } = await import('react');
  return { AttentionCenter: forwardRef(() => <div>attention center</div>) };
});
vi.mock('../../components/command-center/MyWorkspacePanel', () => ({ MyWorkspacePanel: () => null }));
vi.mock('../../components/command-center/QuickActions', () => ({ QuickActions: () => null }));
vi.mock('../../components/command-center/PerspectiveSwitch', () => ({
  PerspectiveSwitch: (p: { value: string; onChange: (v: string) => void }) => <button onClick={() => p.onChange('management')}>perspective {p.value}</button>,
}));
vi.mock('../../components/workspace/TaskFormModal', () => ({ TaskFormModal: () => null }));
vi.mock('../../components/projects/EditProjectModal', () => ({ EditProjectModal: (p: { open: boolean }) => (p.open ? <div>edit project modal</div> : null) }));
vi.mock('../../components/projects/ManageMembersModal', () => ({ ManageMembersModal: (p: { open: boolean }) => (p.open ? <div>members modal</div> : null) }));
vi.mock('../../components/email/EmailComposerModal', () => ({ EmailComposerModal: () => null }));
vi.mock('../../components/captures/CaptureGrid', () => ({ CaptureGrid: (p: { captures: unknown[] }) => <div>capture grid {p.captures.length}</div> }));
vi.mock('../../components/hierarchy/AddHierarchyNodeModal', () => ({
  AddHierarchyNodeModal: (p: { kind: string; buildingId?: string }) => <div>add {p.kind} {p.buildingId ?? ''}</div>,
}));
vi.mock('../../components/hierarchy/HierarchyTree', () => ({
  HierarchyTree: (p: {
    onSelectLocation: (id: string, name: string) => void; onAddLevel: (b: string) => void;
    onSetBuildingPhase: (b: string, phase: string) => void; onDeleteBuilding?: (id: string, name: string) => void;
  }) => (
    <div>
      <button onClick={() => p.onSelectLocation('L1', 'Kitchen')}>pick kitchen</button>
      <button onClick={() => p.onAddLevel('b1')}>add level to b1</button>
      <button onClick={() => p.onSetBuildingPhase('b1', '')}>clear phase</button>
      {p.onDeleteBuilding && <button onClick={() => p.onDeleteBuilding!('b1', 'Villa 12')}>delete villa</button>}
    </div>
  ),
}));

const project = {
  id: 'p1', name: 'Yamm Beach Villas', status: 'active', phase: 'foundation', code: 'YBV', city: 'Abu Dhabi', country: 'UAE',
  description: 'Beach villas on piles.', startDate: '2026-01-15T00:00:00Z',
};

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1']}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetail />} />
          <Route path="/projects/:projectId/rfis" element={<div>subcontractor rfis page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProjectDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.prefs.perspective = 'engineer';
    h.prefs.update = vi.fn();
    useAuthStore.setState({ user: { id: 'me', companyRole: 'civil_engineer' } as never, accessToken: 't', isHydrated: true });
    vi.mocked(projectsApi.getProject).mockResolvedValue(project as never);
    vi.mocked(projectsApi.getMembers).mockResolvedValue([{ userId: 'me', role: 'engineer' }, { userId: 'u2', role: 'viewer' }] as never);
    vi.mocked(projectsApi.getHierarchy).mockResolvedValue([
      { id: 'b1', name: 'Villa 12', levels: [{ id: 'lv1', name: 'G', locations: [{ id: 'L1', name: 'Kitchen', description: 'Check the slab joint.' }] }, { id: 'lv2', name: 'F1', locations: [] }] },
    ] as never);
  });

  it('sends a subcontractor member straight to the RFIs', async () => {
    vi.mocked(projectsApi.getMembers).mockResolvedValue([{ userId: 'me', role: 'subcontractor' }] as never);
    renderPage();
    expect(await screen.findByText('subcontractor rfis page')).toBeInTheDocument();
  });

  it('shows the project header, team count, hierarchy summary and details', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Yamm Beach Villas' })).toBeInTheDocument();
    expect(screen.getAllByText('Active · Foundation · YBV · Abu Dhabi, UAE').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('2 members')).toHaveTextContent('2');
    expect(await screen.findByText('1 building · 2 levels · pick a location to see its captures')).toBeInTheDocument();
    expect(screen.getByText('Beach villas on piles.')).toBeInTheDocument();
    expect(screen.getByText('15 Jan 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New issue/ })).toHaveAttribute('href', '/projects/p1/issues?new=1');
  });

  it('orders the engineer view without a top briefing, and management with one', async () => {
    renderPage();
    await screen.findByText("Here's your engineering overview for today.");
    // Engineers get the briefing only inside "Project health".
    expect(screen.getAllByText('briefing banner')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'perspective engineer' }));
    expect(h.prefs.update).toHaveBeenCalledWith({ perspective: 'management' });
  });

  it('greets management with the project name', async () => {
    h.prefs.perspective = 'management';
    renderPage();
    expect(await screen.findByText("Here's where Yamm Beach Villas stands today.")).toBeInTheDocument();
    expect(await screen.findByText('risk index closed=3')).toBeInTheDocument();
  });

  it('loads captures for a picked location and shows its note', async () => {
    vi.mocked(capturesApi.listCaptures).mockResolvedValue({ data: [{ id: 'c1' }, { id: 'c2' }] } as never);
    renderPage();
    expect(screen.queryByText(/Captures:/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'pick kitchen' }));
    expect(screen.getByText('Captures: Kitchen')).toBeInTheDocument();
    expect(screen.getByText('Check the slab joint.')).toBeInTheDocument();
    expect(await screen.findByText('capture grid 2')).toBeInTheDocument();
    expect(capturesApi.listCaptures).toHaveBeenCalledWith('p1', { locationId: 'L1', perPage: 24, origin: undefined });
    expect(screen.getByRole('link', { name: 'Open 360° viewer' })).toHaveAttribute('href', '/projects/p1/viewer/L1');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.queryByText('Captures: Kitchen')).toBeNull();
  });

  it('opens the add-level modal and clears a building phase', async () => {
    vi.mocked(projectsApi.updateBuilding).mockResolvedValue({} as never);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'add level to b1' }));
    expect(screen.getByText('add level b1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'clear phase' }));
    await waitFor(() => expect(projectsApi.updateBuilding).toHaveBeenCalledWith('p1', 'b1', { phase: undefined }));
  });

  it('only lets permitted roles delete a building, and shows why a delete failed', async () => {
    const { unmount } = renderPage();
    await screen.findByRole('button', { name: 'pick kitchen' });
    expect(screen.queryByRole('button', { name: 'delete villa' })).toBeNull();
    unmount();

    vi.mocked(projectsApi.getMembers).mockResolvedValue([{ userId: 'me', role: 'project_lead' }] as never);
    vi.mocked(projectsApi.deleteBuilding).mockRejectedValue(new Error('Captures still use this building.'));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'delete villa' }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Delete building "Villa 12"?'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Captures still use this building.');
    confirmSpy.mockRestore();
  });

  it('opens the team modal', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Project team and roles' }));
    expect(screen.getByText('members modal')).toBeInTheDocument();
  });
});
