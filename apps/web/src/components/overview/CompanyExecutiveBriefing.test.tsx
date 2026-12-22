import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ getCompanySummary: vi.fn() }));
vi.mock('../../lib/api/reports.api', () => api);
import { CompanyExecutiveBriefing } from './CompanyExecutiveBriefing';

function project(id: string, over: Record<string, unknown> = {}) {
  return {
    projectId: id, projectName: `Project ${id}`,
    risk: { totalOpenRisks: 0, criticalCount: 0, overdueCount: 0 },
    issues: { total: 0, critical: 0, overdue: 0 },
    rfis: { total: 0, overdue: 0 },
    qaqc: { total: 0, critical: 0, overdue: 0 },
    snagging: { total: 0, overdue: 0 },
    bimFailedCount: 0,
    ...over,
  };
}

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><CompanyExecutiveBriefing /></MemoryRouter></QueryClientProvider>);
}

describe('CompanyExecutiveBriefing', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing when the company has no projects', async () => {
    api.getCompanySummary.mockResolvedValue({ projects: [] });
    const { container } = renderIt();
    await vi.waitFor(() => expect(container.querySelector('.animate-pulse')).toBeNull());
    expect(container).toBeEmptyDOMElement();
  });

  it('says there is not enough data when nothing has been recorded', async () => {
    api.getCompanySummary.mockResolvedValue({ projects: [project('a')] });
    renderIt();
    expect(await screen.findByText('Not enough data yet')).toBeInTheDocument();
    expect(screen.getByText('1 project')).toBeInTheDocument();
    expect(screen.getByText(/not enough activity to assess overall status/)).toBeInTheDocument();
    expect(screen.queryByText('Projects needing attention')).not.toBeInTheDocument();
  });

  it('is stable when there is activity but nothing flagged', async () => {
    api.getCompanySummary.mockResolvedValue({ projects: [project('a', { issues: { total: 4, critical: 0, overdue: 0 } })] });
    renderIt();
    expect(await screen.findByText('Stable')).toBeInTheDocument();
    expect(screen.getByText('No critical issues, overdue items, or unresolved risks were found across the portfolio. Status is stable.')).toBeInTheDocument();
  });

  it('ranks projects by worst severity and links each to its project', async () => {
    api.getCompanySummary.mockResolvedValue({
      projects: [
        project('a', { rfis: { total: 3, overdue: 2 } }),
        project('b', { risk: { totalOpenRisks: 5, criticalCount: 1, overdueCount: 3 } }),
      ],
    });
    renderIt();
    expect(await screen.findByText('Needs immediate attention')).toBeInTheDocument();
    expect(screen.getByText('Engineering delivery is at risk across the portfolio because 1 critical risk remain open (Project b).')).toBeInTheDocument();
    expect(screen.getByText('2 projects with flagged items')).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/projects/b', '/projects/a']);
    expect(links[0]).toHaveTextContent('1 critical risk open');
    expect(links[0]).toHaveTextContent('+1 more');
    expect(links[1]).toHaveTextContent('2 overdue RFIs');
  });

  it('shows five projects until expanded', async () => {
    api.getCompanySummary.mockResolvedValue({
      projects: Array.from({ length: 7 }, (_, i) => project(String(i), { snagging: { total: 1, overdue: 1 } })),
    });
    renderIt();
    expect(await screen.findByText('Status is stable across the portfolio. 1 routine item may be worth a look.')).toBeInTheDocument();
    expect(await screen.findAllByRole('link')).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByRole('link')).toHaveLength(7);
    await userEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('link')).toHaveLength(5);
  });
});
