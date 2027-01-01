import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Risk, RiskDataAvailability, RiskExecutiveSummary, RiskMatrixDiscrepancy } from '../../lib/api/risk.api';

vi.mock('../../lib/api/risk.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api/risk.api')>();
  return {
    ...actual,
    recalculateRisk: vi.fn(),
    getRiskSummary: vi.fn(),
    getTopRisks: vi.fn(),
    getEmergingRisks: vi.fn(),
    getRiskByDiscipline: vi.fn(),
    getRiskClusters: vi.fn(),
    getRiskDataAvailability: vi.fn(),
    listRisks: vi.fn(),
    getMatrixDiscrepancies: vi.fn(),
    getRiskHeatmap: vi.fn(),
    getRiskMovement: vi.fn(),
    getRiskByEntity: vi.fn(),
    setHumanAssessment: vi.fn(),
    setHumanAssessmentByEntity: vi.fn(),
    setMatrixOverride: vi.fn(),
    downloadRiskPdf: vi.fn(),
    getAiBriefing: vi.fn(),
  };
});
vi.mock('../../lib/api/projects.api', () => ({
  getProject: vi.fn(),
  getMembers: vi.fn(),
}));
vi.mock('./RiskGraphView', () => ({
  RiskGraphView: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="graph-view"><button onClick={onClose}>close graph</button></div>
  ),
}));

import * as riskApi from '../../lib/api/risk.api';
import * as projectsApi from '../../lib/api/projects.api';
import { RiskIntelligenceSection, HumanAssessmentPanel, InlineRiskAssessment } from './RiskIntelligenceSection';

const api = vi.mocked(riskApi);

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const emptyAvailability: RiskDataAvailability = {
  rfisAvailable: 0, issuesAvailable: 0, snagItemsAvailable: 0, qaInspectionsAvailable: 0,
  qaqcRecordsAvailable: 0, drawingsAvailable: 0, submittalsAvailable: 0,
  bimElementRelationships: 'Not available', programmeData: 'Not connected', procurementData: 'Not connected',
};

const summary: RiskExecutiveSummary = {
  overallScore: 40, overallLevel: 'MODERATE', overallScoreTrendPct: null, criticalCount: 0, highCount: 0,
  increasingCount: 0, overdueCount: 0, openDiscrepancyCount: 0, totalOpenRisks: 0,
};

function makeRisk(over: Partial<Risk & { discrepancy: RiskMatrixDiscrepancy | null }> = {}): Risk & { discrepancy: RiskMatrixDiscrepancy | null } {
  return {
    id: 'r1', companyId: 'c1', projectId: 'p1', rootNodeId: 'n1', title: 'Late MEP shop drawings', category: 'design',
    automatedScore: 50, automatedLevel: 'MODERATE', score: 50, level: 'MODERATE',
    probability: 1, impact: 2, exposure: 3, dependency: 4, urgency: 5, recurrence: 6,
    confidenceLevel: 'MEDIUM', trend: 'STABLE', status: 'ACTIVE',
    firstDetectedAt: '2026-12-01T00:00:00Z', lastCalculatedAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    discrepancy: null,
    ...over,
  } as Risk & { discrepancy: RiskMatrixDiscrepancy | null };
}

async function pick(user: ReturnType<typeof userEvent.setup>, comboName: string, optionName: string) {
  await user.click(screen.getByRole('combobox', { name: comboName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getRiskSummary.mockResolvedValue(summary);
  api.getTopRisks.mockResolvedValue([]);
  api.getEmergingRisks.mockResolvedValue([]);
  api.getRiskByDiscipline.mockResolvedValue([]);
  api.getRiskClusters.mockResolvedValue([]);
  api.getRiskDataAvailability.mockResolvedValue(emptyAvailability);
  api.listRisks.mockResolvedValue([]);
  api.getMatrixDiscrepancies.mockResolvedValue([]);
  api.getRiskHeatmap.mockResolvedValue([]);
  api.getRiskMovement.mockResolvedValue({ windowDays: 7, emerged: [], worsened: [], improved: [], resolvedDuringPeriod: [], unresolved: [] });
  api.recalculateRisk.mockResolvedValue({ recalculated: true });
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Yamm Villas', code: 'YBV' } as never);
  vi.mocked(projectsApi.getMembers).mockResolvedValue([]);
});

describe('RiskIntelligenceSection', () => {
  it('shows the "building" empty state and disables export when the project has no source data', async () => {
    wrap(<RiskIntelligenceSection projectId="p1" />);
    expect(await screen.findByText('Risk intelligence is building.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export report/ })).toBeDisabled();
    expect(api.getRiskMovement).toHaveBeenCalledWith('p1', 7);
  });

  it('recalculates on Refresh and shows the API error when it fails', async () => {
    const user = userEvent.setup();
    api.recalculateRisk.mockRejectedValueOnce(new Error('Engine offline'));
    wrap(<RiskIntelligenceSection projectId="p1" />);
    await screen.findByText('Risk intelligence is building.');
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(api.recalculateRisk).toHaveBeenCalledWith('p1'));
    expect(await screen.findByText('Engine offline')).toBeInTheDocument();
  });

  it('opens and closes the risk graph', async () => {
    const user = userEvent.setup();
    wrap(<RiskIntelligenceSection projectId="p1" />);
    await user.click(screen.getByRole('button', { name: 'View risk graph' }));
    expect(screen.getByTestId('graph-view')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'close graph' }));
    expect(screen.queryByTestId('graph-view')).not.toBeInTheDocument();
  });

  it('hides the empty state once any data source has records and enables the export', async () => {
    api.getRiskDataAvailability.mockResolvedValue({ ...emptyAvailability, rfisAvailable: 3 });
    wrap(<RiskIntelligenceSection projectId="p1" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Export report/ })).toBeEnabled());
    expect(screen.queryByText('Risk intelligence is building.')).not.toBeInTheDocument();
  });

  it('exports the PDF named after the project code and surfaces download errors', async () => {
    const user = userEvent.setup();
    api.getRiskDataAvailability.mockResolvedValue({ ...emptyAvailability, issuesAvailable: 1 });
    api.downloadRiskPdf.mockRejectedValueOnce(new Error('PDF failed'));
    wrap(<RiskIntelligenceSection projectId="p1" />);
    await screen.findByText('Yamm Villas');
    const btn = screen.getByRole('button', { name: /Export report/ });
    await waitFor(() => expect(btn).toBeEnabled());
    await user.click(btn);
    await waitFor(() => expect(api.downloadRiskPdf).toHaveBeenCalled());
    const [pid, filename, briefing] = api.downloadRiskPdf.mock.calls[0];
    expect(pid).toBe('p1');
    expect(filename).toMatch(/^YBV-risk-report-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(briefing).toBeUndefined();
    expect(await screen.findByText('PDF failed')).toBeInTheDocument();
  });
});

describe('HumanAssessmentPanel', () => {
  it('previews probability × impact and saves against an existing risk', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    api.setHumanAssessment.mockResolvedValue({} as never);
    wrap(<HumanAssessmentPanel projectId="p1" risk={makeRisk()} onChanged={onChanged} />);

    expect(await screen.findByText('Select probability and impact to see the score.')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save assessment' });
    expect(save).toBeDisabled();

    await pick(user, 'Probability', '4 - Likely');
    await pick(user, 'Impact', '3 - Moderate');
    expect(screen.getByText('12')).toBeInTheDocument();
    // still disabled until a primary driver is chosen
    expect(save).toBeDisabled();
    await pick(user, 'Primary driver', 'Safety');
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(() => expect(api.setHumanAssessment).toHaveBeenCalledWith('p1', 'r1', {
      probability: 4, impact: 3, primaryDriver: 'SAFETY', secondaryDriver: null,
    }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('shows a saved assessment collapsed with its drivers and AI score', async () => {
    wrap(
      <HumanAssessmentPanel
        projectId="p1"
        risk={makeRisk({
          humanScore: 16, humanLevel: 'VERY_HIGH', primaryDriver: 'COST', secondaryDriver: 'DESIGN',
          aiScore: 9, aiLevel: 'MEDIUM', aiConfidence: 70,
        })}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText('16')).toBeInTheDocument();
    expect(screen.getByText('Very High')).toBeInTheDocument();
    expect(screen.getByText('Driver: Cost / Design')).toBeInTheDocument();
    expect(screen.getByText('9/25')).toBeInTheDocument();
    expect(screen.getByText(/Confidence: 70%/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save assessment' })).not.toBeInTheDocument();
  });

  it('shows the human/AI discrepancy banner and records the reviewer decision', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    api.setMatrixOverride.mockResolvedValue({} as never);
    const risk = makeRisk({
      humanScore: 4, humanLevel: 'LOW', aiScore: 20, aiLevel: 'CRITICAL',
      discrepancy: { hasDiscrepancy: true, reviewed: false, levelGap: 3 } as RiskMatrixDiscrepancy,
    });
    wrap(<HumanAssessmentPanel projectId="p1" risk={risk} onChanged={onChanged} />);
    expect(screen.getByText('Human and AI disagree:')).toBeInTheDocument();
    expect(screen.getByText(/3 levels apart/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Accept AI Assessment' }));
    await waitFor(() => expect(api.setMatrixOverride).toHaveBeenCalledWith('p1', 'r1', { decision: 'ACCEPT_AI' }));
    await user.click(screen.getByRole('button', { name: 'Keep Human Assessment' }));
    await waitFor(() => expect(api.setMatrixOverride).toHaveBeenCalledWith('p1', 'r1', { decision: 'KEEP_HUMAN' }));
    expect(onChanged).toHaveBeenCalledTimes(2);
  });
});

describe('InlineRiskAssessment', () => {
  it('bootstraps an assessment by entity when the engine has no risk for the item yet', async () => {
    const user = userEvent.setup();
    api.getRiskByEntity.mockResolvedValue(null as never);
    api.setHumanAssessmentByEntity.mockResolvedValue({} as never);
    wrap(<InlineRiskAssessment projectId="p1" nodeType="rfi" entityId="rfi-9" />);
    expect(await screen.findByText(/No automated risk signals detected for this item yet/)).toBeInTheDocument();
    expect(api.getRiskByEntity).toHaveBeenCalledWith('p1', 'rfi', 'rfi-9');

    await screen.findByRole('combobox', { name: 'Probability' });
    await pick(user, 'Probability', '2 - Unlikely');
    await pick(user, 'Impact', '5 - Severe');
    await pick(user, 'Primary driver', 'Quality');
    await pick(user, 'Secondary driver', 'Rework');
    const panel = screen.getByText(/Risk Score/).closest('div') as HTMLElement;
    expect(within(panel).getByText('10')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save assessment' }));
    await waitFor(() => expect(api.setHumanAssessmentByEntity).toHaveBeenCalledWith('p1', 'rfi', 'rfi-9', {
      probability: 2, impact: 5, primaryDriver: 'QUALITY', secondaryDriver: 'REWORK',
    }));
  });
});
