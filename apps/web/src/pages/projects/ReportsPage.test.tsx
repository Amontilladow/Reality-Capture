import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ReportsPage from './ReportsPage';
import * as reportsApi from '../../lib/api/reports.api';
import * as projectsApi from '../../lib/api/projects.api';
import * as documentsApi from '../../lib/api/documents.api';
import * as rfisApi from '../../lib/api/rfis.api';
import * as riskApi from '../../lib/api/risk.api';
import * as client from '../../lib/api/client';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
}));
vi.mock('../../lib/api/reports.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/projects.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/documents.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/rfis.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/risk.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/client', async (orig) => ({ ...(await orig<typeof import('../../lib/api/client')>()), apiDownload: vi.fn() }));

function kpis(overrides: Partial<reportsApi.ReportKpis> = {}): reportsApi.ReportKpis {
  return {
    project: { name: 'Tower A', code: 'TWA' },
    issues: {
      summary: { total: 5, open: 2, inProgress: 1, resolved: 1, closed: 1, critical: 1, overdue: 2, createdThisWeek: 0, closedThisWeek: 0 },
      byStatus: { open: 2, in_progress: 1, resolved: 1, closed: 1 },
      byPriority: { critical: 1, high: 2, low: 2 },
      byDiscipline: { structural: 3, mep: 2 },
      openList: [
        { id: 'i-low-000000', issueNumber: 'ISS-002', title: 'Loose handrail', status: 'open', priority: 'low' },
        { id: 'i-crit-00000', issueNumber: 'ISS-001', title: 'Cracked slab', status: 'open', priority: 'critical', assignedToName: 'Rahul' },
      ],
    },
    snagging: {
      summary: { total: 4, open: 2, fixed: 1, verified: 1, overdue: 0 },
      byStatus: { open: 2, fixed: 1, verified: 1 }, byPriority: { high: 4 }, byTrade: { Painting: 4 },
      openList: [{ id: 's1-xxxxxxxx', title: 'Paint chip', status: 'open', priority: 'high' }],
    },
    rfis: {
      summary: { total: 3, open: 1, answered: 2, overdue: 1 },
      byDrawingImpact: {},
      drawingUpdateStatus: { totalRequiringDrawingUpdate: 2, applied: 1, notApplied: 1 },
      notAppliedList: [{ id: 'rfi-1', rfiNumber: 'RFI-009', subject: 'Beam depth', drawingImpactLevel: 'yes', createdAt: new Date().toISOString() }],
    },
    qaqc: {
      summary: {
        total: 0, ncrTotal: 0, sorTotal: 0, wirTotal: 0, mirTotal: 0, ncrOpen: 0, sorOpen: 0, wirOpen: 0, mirOpen: 0,
        pendingConfirmation: 0, ncrClosed: 0, sorClosed: 0, wirClosed: 0, mirClosed: 0, critical: 0, overdue: 0,
      },
      byRecordType: {}, byStatus: {}, byPriority: {}, openList: [],
    },
    ...overrides,
  };
}

const riskSummary = { overallScore: 62, overallLevel: 'HIGH', criticalCount: 2, overdueCount: 1, openDiscrepancyCount: 4, totalOpenRisks: 7 };

function setDesktop(desktop: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true, writable: true,
    value: (q: string) => ({ matches: desktop, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }),
  });
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/reports']}>
        <Routes><Route path="/projects/:projectId/reports" element={<ReportsPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ReportsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setDesktop(true);
    vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Tower A', code: 'TWA' } as never);
    vi.mocked(reportsApi.getReportKpis).mockResolvedValue(kpis());
    vi.mocked(documentsApi.listDocuments).mockResolvedValue({ data: [], meta: { total: 0 } } as never);
    vi.mocked(riskApi.getRiskSummary).mockResolvedValue(riskSummary as never);
    vi.mocked(riskApi.getTopRisks).mockResolvedValue([{ id: 'r1', title: 'Late steel delivery', level: 'HIGH', score: 71 }] as never);
  });
  afterEach(() => {
    // jsdom has no matchMedia by default; restore that.
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  it('leads each section with a one-line implication built from the counts', async () => {
    renderPage();
    expect(await screen.findByText('1 critical and 2 overdue out of 5 issues need attention.')).toBeInTheDocument();
    expect(screen.getByText('4 snag items tracked, none critical or overdue.')).toBeInTheDocument();
    expect(screen.getByText('1 overdue out of 3 RFIs need attention.')).toBeInTheDocument();
    expect(screen.getByText('No QA/QC records logged on this project yet.')).toBeInTheDocument();
    expect(screen.getByText('No NCR/SOR/WIR/MIR records logged on this project yet.')).toBeInTheDocument();
    expect(reportsApi.getReportKpis).toHaveBeenCalledWith('p1');
    expect(riskApi.getTopRisks).toHaveBeenCalledWith('p1', 3);
    expect(documentsApi.listDocuments).toHaveBeenCalledWith('p1', { perPage: 100, docType: 'report_attachment' });
  });

  it('shows the risk headline, top risks and snag close-out percentage', async () => {
    renderPage();
    expect(await screen.findByText('Late steel delivery')).toBeInTheDocument();
    expect(screen.getByText('71/100')).toBeInTheDocument();
    expect(screen.getByText('7 open risks, 2 critical')).toBeInTheDocument();
    // 1 fixed + 1 verified of 4 snags = 50%
    expect(screen.getAllByText('50%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unassigned', { selector: 'td' }).length).toBeGreaterThan(0);
    expect(screen.getByText('No report attachments uploaded yet.')).toBeInTheDocument();
  });

  it('expands the not-applied drawing list and sends a reminder, then marks it Sent', async () => {
    vi.mocked(rfisApi.remindRfiDrawingUpdate).mockResolvedValue({} as never);
    renderPage();
    const tile = await screen.findByText('Drawing/Model Updated: Applied');
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.queryByText('Beam depth')).toBeNull();
    fireEvent.click(tile);
    expect(screen.getByText('Beam depth')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByRole('button', { name: 'Sent' })).toBeInTheDocument();
    expect(rfisApi.remindRfiDrawingUpdate).toHaveBeenCalledWith('p1', 'rfi-1');
  });

  it('says so when every RFI drawing update is applied', async () => {
    vi.mocked(reportsApi.getReportKpis).mockResolvedValue(kpis({
      rfis: { summary: { total: 1, open: 0, answered: 1, overdue: 0 }, byDrawingImpact: {}, drawingUpdateStatus: { totalRequiringDrawingUpdate: 1, applied: 1, notApplied: 0 }, notAppliedList: [] },
    }));
    renderPage();
    fireEvent.click(await screen.findByText('Drawing/Model Updated: Applied'));
    expect(screen.getByText('Every RFI requiring a drawing update has been applied.')).toBeInTheDocument();
  });

  it('downloads the PDF under the project code and shows an error when it fails', async () => {
    vi.mocked(client.apiDownload).mockRejectedValueOnce(new Error('Server down'));
    renderPage();
    await screen.findByText('Late steel delivery');
    fireEvent.click(screen.getByRole('button', { name: /Export as PDF/ }));
    await waitFor(() => expect(client.apiDownload).toHaveBeenCalledWith('/projects/p1/reports/pdf', 'TWA-report.pdf'));
    expect(await screen.findByText('Server down')).toBeInTheDocument();
  });

  it('generates the AI briefing on demand and shows the unavailable reason', async () => {
    vi.mocked(reportsApi.getReportsBriefing).mockResolvedValue({ unavailable: true, reason: 'AI is switched off for this company.' } as never);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Generate' });
    expect(reportsApi.getReportsBriefing).not.toHaveBeenCalled();
    fireEvent.click(btn);
    expect(await screen.findByText('AI is switched off for this company.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
  });

  it('renders the full briefing structure when the AI returns one', async () => {
    vi.mocked(reportsApi.getReportsBriefing).mockResolvedValue({
      conclusion: 'Project is at risk.', drivers: ['Two overdue issues'], impact: 'Handover slips', action: 'Close ISS-001', evidence: ['ISS-001', 'RFI-009'],
    } as never);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('Project is at risk.')).toBeInTheDocument();
    expect(screen.getByText('Two overdue issues')).toBeInTheDocument();
    expect(screen.getByText('Handover slips')).toBeInTheDocument();
    expect(screen.getByText('Evidence: ISS-001 · RFI-009')).toBeInTheDocument();
  });

  it('folds each section to its title and summary on a phone', async () => {
    setDesktop(false);
    renderPage();
    const fold = await screen.findByRole('button', { name: /Issues.*1 critical and 2 overdue out of 5 issues need attention\./ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /Uploaded documents.*0 attachments/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Risk.*62\/100 · 7 open risks/ })).toBeInTheDocument();
  });
});
