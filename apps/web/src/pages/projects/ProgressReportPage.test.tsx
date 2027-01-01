import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import ProgressReportPage from './ProgressReportPage';
import * as pr from '../../lib/api/progress-reports.api';
import * as projectsApi from '../../lib/api/projects.api';
import type { ProgressReport, ProgressReportIssueRow } from '../../lib/api/progress-reports.api';

vi.mock('../../lib/api/progress-reports.api', () => ({
  getProgressReport: vi.fn(), downloadProgressReportPdf: vi.fn(), createProgressReportShare: vi.fn(),
  listProgressReportShares: vi.fn(), revokeProgressReportShare: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getHierarchy: vi.fn() }));

const issue = (id: string, title: string): ProgressReportIssueRow => ({ id, issueNumber: id.toUpperCase(), title, status: 'open', priority: 'high' }) as ProgressReportIssueRow;
const base: ProgressReport = {
  project: { name: 'YBV' }, dateFrom: '', dateTo: '', generatedAt: '', captureCount: 0, captures: [],
  newIssues: [], closedIssues: [], overdueIssues: [], blockers: [],
};

function renderPage() {
  return renderWithProviders(<ProgressReportPage />, { route: '/projects/p1/progress-report', path: '/projects/:projectId/progress-report' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV', code: 'YBV01' } as never);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue([{ id: 'b1', name: 'Villa A', levels: [{ id: 'l1', name: 'Ground' }] }] as never);
  vi.mocked(pr.getProgressReport).mockResolvedValue(base);
  vi.mocked(pr.listProgressReportShares).mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());

describe('ProgressReportPage', () => {
  it('reports no activity for an empty period and requests the last seven days', async () => {
    renderPage();
    expect(await screen.findByText('No activity recorded in this reporting period.')).toBeInTheDocument();
    expect(screen.getByText('No captures in this date range.')).toBeInTheDocument();
    const [, filters] = vi.mocked(pr.getProgressReport).mock.calls[0];
    const days = (Date.parse(filters.dateTo) - Date.parse(filters.dateFrom)) / 86_400_000;
    expect(Math.round(days)).toBe(8);
    expect(filters.buildingId).toBeUndefined();
  });

  it('leads with blockers and overdue issues and lists them', async () => {
    vi.mocked(pr.getProgressReport).mockResolvedValue({
      ...base, blockers: [issue('i1', 'Leaking sleeve')], overdueIssues: [issue('i2', 'Missing fire damper'), issue('i3', 'Cracked slab')],
      captureCount: 5, captures: [{ id: 'c1', locationName: 'Lobby' }] as never,
      elementProgress: { overallCompletionPct: 40, byLevel: [{ levelId: 'l1', levelName: 'Ground', buildingName: 'Villa A', elementComplete: 4, elementTotal: 10, elementCompletionPct: 40, zoneStatus: null }] as never },
    });
    renderPage();
    expect(await screen.findByText('1 blocker and 2 overdue issues need attention this period.')).toBeInTheDocument();
    expect(screen.getByText('Leaking sleeve')).toBeInTheDocument();
    expect(screen.getByText('Captures (showing 1 of 5)')).toBeInTheDocument();
    expect(screen.getByText('Planned vs Actual Progress (40% complete)')).toBeInTheDocument();
    expect(screen.getByText('4/10')).toBeInTheDocument();
    expect(screen.getByText('No new issues in this date range.')).toBeInTheDocument();
  });

  it('summarises net issue movement when nothing is blocked', async () => {
    vi.mocked(pr.getProgressReport).mockResolvedValue({ ...base, closedIssues: [issue('a', 'A'), issue('b', 'B')], newIssues: [issue('c', 'C')] });
    renderPage();
    expect(await screen.findByText('No blockers or overdue issues this period. The team closed 1 more issue than were opened (2 closed, 1 new).')).toBeInTheDocument();
  });

  it('filters by building and level', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('No activity recorded in this reporting period.');
    await user.click(screen.getByRole('combobox', { name: 'Building' }));
    await user.click(await screen.findByRole('option', { name: 'Villa A' }));
    await user.click(screen.getByRole('combobox', { name: 'Level' }));
    await user.click(await screen.findByRole('option', { name: 'Ground' }));
    await waitFor(() => expect(pr.getProgressReport).toHaveBeenLastCalledWith('p1', expect.objectContaining({ buildingId: 'b1', levelId: 'l1' })));
  });

  it('downloads the PDF named after the project code and shows download errors', async () => {
    vi.mocked(pr.downloadProgressReportPdf).mockRejectedValueOnce(new Error('PDF service down'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('No activity recorded in this reporting period.');
    await screen.findByText('YBV');
    await user.click(screen.getByRole('button', { name: /Download PDF/ }));
    expect(await screen.findByText('PDF service down')).toBeInTheDocument();
    const [pid, , filename] = vi.mocked(pr.downloadProgressReportPdf).mock.calls[0];
    expect(pid).toBe('p1');
    expect(filename).toMatch(/^YBV01-progress-report-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  it('shows a report load error', async () => {
    vi.mocked(pr.getProgressReport).mockRejectedValue(new Error('Report failed'));
    renderPage();
    expect(await screen.findByText('Report failed')).toBeInTheDocument();
  });

  it('generates, copies and revokes share links', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    vi.mocked(pr.listProgressReportShares).mockResolvedValue([
      { id: 's1', dateFrom: past, dateTo: past, expiresAt: future, revokedAt: null },
      { id: 's2', dateFrom: past, dateTo: past, expiresAt: past, revokedAt: null },
    ] as never);
    vi.mocked(pr.createProgressReportShare).mockResolvedValue({ shareUrl: 'https://m4os.test/r/abc' } as never);
    vi.mocked(pr.revokeProgressReportShare).mockResolvedValue({} as never);
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Active')).toBeInTheDocument();
    expect(within(dialog).getByText('Expired')).toBeInTheDocument();
    const expiry = within(dialog).getByLabelText('Expires in (days)');
    await user.clear(expiry);
    await user.type(expiry, '30');
    await user.click(within(dialog).getByRole('button', { name: 'Generate link' }));
    expect(await within(dialog).findByDisplayValue('https://m4os.test/r/abc')).toBeInTheDocument();
    expect(pr.createProgressReportShare).toHaveBeenCalledWith('p1', expect.objectContaining({ dateFrom: expect.any(String) }), 30);
    expect(within(dialog).getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute('href', 'https://wa.me/?text=https%3A%2F%2Fm4os.test%2Fr%2Fabc');
    await user.click(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('https://m4os.test/r/abc');
    expect(await within(dialog).findByText('Copied!')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(pr.revokeProgressReportShare).toHaveBeenCalledWith('p1', 's1'));
  });
});
