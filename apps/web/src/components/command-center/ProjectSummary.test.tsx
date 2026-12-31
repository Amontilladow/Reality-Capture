import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ProjectSummary } from './ProjectSummary';
import type { ProjectBriefing } from '../overview/useProjectBriefing';
import type { CommandCenterSummary } from '../../lib/api/workspace.api';

const brief = (over = {}) => ({
  isLoading: false, status: 'at_risk', conclusion: 'One QA/QC record is overdue.', signals: [],
  risk: { overallScore: 33.6, overallLevel: 'MODERATE', totalOpenRisks: 5 }, ...over,
}) as unknown as ProjectBriefing;
const kpis = (over = {}) => ({
  kpis: { totalDrawings: 60, drawingsUnderReview: 4, pendingActions: 12, overdueItems: 2, documentCompliance: 82, complianceBasis: { approved: 41, known: 50, minimum: 5 }, ...over },
}) as unknown as CommandCenterSummary;

function show(props: Partial<Parameters<typeof ProjectSummary>[0]> = {}) {
  const onShowOverdue = vi.fn();
  render(<MemoryRouter><ProjectSummary projectId="p1" brief={brief()} data={kpis()} isLoading={false} isError={false} onShowOverdue={onShowOverdue} {...props} /></MemoryRouter>);
  return onShowOverdue;
}

describe('ProjectSummary', () => {
  it('states the conclusion and the four figures', async () => {
    const onShowOverdue = show();
    expect(screen.getByText('At risk')).toBeInTheDocument();
    expect(screen.getByText('One QA/QC record is overdue.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Drawings approved\s*82%\s*41 of 50, 4 under review/ })).toHaveAttribute('href', '/projects/p1/site-drawings');
    expect(screen.getByRole('link', { name: /Risk index\s*34\s*Moderate, 5 open/ })).toHaveAttribute('href', '/projects/p1/risk');
    await userEvent.click(screen.getByRole('button', { name: /Overdue\s*2/ }));
    expect(onShowOverdue).toHaveBeenCalled();
  });

  it('counts drawings when too few have a status, and has nothing to press at zero overdue', () => {
    show({ data: kpis({ documentCompliance: null, overdueItems: 0 }), brief: brief({ risk: undefined }) });
    expect(screen.getByRole('link', { name: /Drawings\s*60\s*4 under review/ })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('No risk data yet')).toBeInTheDocument();
  });

  it('keeps the conclusion when the figures fail to load', () => {
    show({ data: undefined, isError: true });
    expect(screen.getByText('One QA/QC record is overdue.')).toBeInTheDocument();
    expect(screen.getByText(/Couldn't load the project figures/)).toBeInTheDocument();
  });
});
