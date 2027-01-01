import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, configure } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RfisPage from './RfisPage';
import * as rfisApi from '../../lib/api/rfis.api';
import * as projectsApi from '../../lib/api/projects.api';
import { useAuthStore } from '../../store/auth.store';
import { confirmDialog } from '../../store/confirm.store';
import { getProjectAccess } from '../../lib/api/project-access.api';
import { PROJECT_CAPABILITIES, type ProjectCapabilities } from '@engineeringos/types';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
}));
vi.mock('../../lib/api/rfis.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/projects.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/rfis/RfiFormModal', () => ({
  RfiFormModal: (p: { open: boolean; raisedByOrganizationSlot?: string }) => (p.open ? <div>new rfi form slot={p.raisedByOrganizationSlot ?? 'none'}</div> : null),
}));
vi.mock('../../components/rfis/UploadRfiModal', () => ({ UploadRfiModal: (p: { open: boolean }) => (p.open ? <div>upload rfi modal</div> : null) }));
vi.mock('../../components/rfis/RfiNoticeLetterModal', () => ({
  RfiNoticeLetterModal: (p: { open: boolean; rfi: { rfiNumber: string } | null }) => (p.open ? <div>notice letter for {p.rfi?.rfiNumber}</div> : null),
}));

const rfi = (o: Record<string, unknown> = {}) => ({
  id: 'r1', rfiNumber: 'YBV-RFI-001', subject: 'Slab edge detail', status: 'submitted', priority: 'high', discipline: 'structural',
  costImpactLevel: 'no', timeImpactLevel: 'no', drawingImpactLevel: 'no', dueDate: null, assignedToName: null, ...o,
});

function renderPage(view: 'main' | 'subcontractor' = 'main', url = '/projects/p1/rfis') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/projects/:projectId/rfis" element={<RfisPage view={view} />} />
          <Route path="/projects/:projectId/rfis/:rfiId" element={<div>rfi detail page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function setMembers(role: string) {
  vi.mocked(projectsApi.getMembers).mockResolvedValue([{ userId: 'me', role, firstName: 'Mo', lastName: 'K', email: 'me@x.co' }] as never);
}

describe('RfisPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: 'me', companyRole: 'civil_engineer' } as never, accessToken: 't', isHydrated: true });
    setMembers('engineer');
    vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Yamm Beach Villas', code: 'YBV' } as never);
    vi.mocked(rfisApi.getRfiSummary).mockResolvedValue({ total: 4, open: 2, overdue: 1 } as never);
    vi.mocked(rfisApi.listRfis).mockResolvedValue({ data: [rfi()], meta: { total: 1, perPage: 100, page: 1 } } as never);
  });

  it('shows the register, the summary counts and an empty-state message', async () => {
    vi.mocked(rfisApi.listRfis).mockResolvedValue({ data: [], meta: { total: 0, perPage: 100, page: 1 } } as never);
    renderPage();
    expect(await screen.findByText('No RFIs yet. Raise one to ask a formal question that needs a documented answer.')).toBeInTheDocument();
    expect(screen.getByText('4 total')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toHaveClass('text-danger');
    expect(screen.getByRole('heading', { name: "Main Contractor's RFIs" })).toBeInTheDocument();
    expect(rfisApi.listRfis).toHaveBeenCalledWith('p1', expect.objectContaining({ page: 1, perPage: 100, view: 'main', status: undefined }));
  });

  it('opens the form straight away for ?new=1 and passes the subcontractor slot on that window', async () => {
    renderPage('subcontractor', '/projects/p1/rfis?new=1');
    expect(await screen.findByText('new rfi form slot=subcontractor')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Subcontractor's RFIs" })).toBeInTheDocument();
    // Upload only exists on the main window.
    expect(screen.queryByRole('button', { name: /Upload RFI/ })).toBeNull();
  });

  it('makes the main window read-only for a subcontractor member', async () => {
    setMembers('subcontractor');
    vi.mocked(rfisApi.listRfis).mockResolvedValue({ data: [], meta: { total: 0, perPage: 100, page: 1 } } as never);
    renderPage('main');
    expect(await screen.findByText('Read-only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New RFI/ })).toBeNull();
    expect(screen.getByText('No RFIs yet.')).toBeInTheDocument();
  });

  it('filters by status through the list query', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Slab edge detail');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Answered' }));
    await waitFor(() => expect(rfisApi.listRfis).toHaveBeenLastCalledWith('p1', expect.objectContaining({ status: 'answered' })));
  });

  it('shows impact badges and offers a notice letter only for cost/time-impacting RFIs', async () => {
    vi.mocked(rfisApi.listRfis).mockResolvedValue({
      data: [rfi({ costImpactLevel: 'yes', timeImpactLevel: 'yes', noticeLetterStatus: 'draft' })], meta: { total: 1, perPage: 100, page: 1 },
    } as never);
    renderPage();
    expect((await screen.findAllByText('Cost')).length).toBeGreaterThan(0);
    expect(screen.getByText('⏱ Time')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit letter' }));
    expect(screen.getByText('notice letter for YBV-RFI-001')).toBeInTheDocument();
  });

  it('toggles the drawing update applied state and sends a reminder', async () => {
    vi.mocked(rfisApi.listRfis).mockResolvedValue({
      data: [rfi({ drawingImpactLevel: 'yes', drawingUpdateApplied: false })], meta: { total: 1, perPage: 100, page: 1 },
    } as never);
    vi.mocked(rfisApi.markRfiDrawingApplied).mockResolvedValue({} as never);
    vi.mocked(rfisApi.remindRfiDrawingUpdate).mockRejectedValue(new Error('No owner to remind'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Not applied' }));
    await waitFor(() => expect(rfisApi.markRfiDrawingApplied).toHaveBeenCalledWith('p1', 'r1'));
    expect(rfisApi.markRfiDrawingNotApplied).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remind' }));
    expect(await screen.findByText('No owner to remind')).toBeInTheDocument();
  });

  it('opens an RFI when its row is clicked', async () => {
    renderPage();
    const cells = await screen.findAllByText('Slab edge detail');
    fireEvent.click(cells[cells.length - 1]);
    expect(await screen.findByText('rfi detail page')).toBeInTheDocument();
  });

  it('lets a project lead bulk-delete selected RFIs after confirming', async () => {
    setMembers('project_lead');
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(rfisApi.bulkDeleteRfis).mockResolvedValue({} as never);
    renderPage();
    const box = await screen.findByRole('checkbox', { name: 'Select YBV-RFI-001' });
    fireEvent.click(box);
    const bar = (await screen.findByText('1 selected')).parentElement as HTMLElement;
    fireEvent.click(within(bar).getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(rfisApi.bulkDeleteRfis).toHaveBeenCalledWith('p1', ['r1']));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 1 RFI(s)? This cannot be undone.');
  });

  it('offers no selection to a plain member', async () => {
    // The server says this member may change nothing here.
    vi.mocked(getProjectAccess).mockResolvedValueOnce(Object.fromEntries(PROJECT_CAPABILITIES.map((c) => [c, false])) as ProjectCapabilities);
    useAuthStore.setState({ user: { id: 'me', companyRole: 'project_engineer' } as never, accessToken: 't', isHydrated: true });
    renderPage();
    await screen.findAllByText('Slab edge detail');
    expect(screen.queryByRole('checkbox', { name: 'Select YBV-RFI-001' })).toBeNull();
  });
});
