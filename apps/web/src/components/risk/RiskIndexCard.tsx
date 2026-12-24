import { DashCard, RadialGauge } from '../dash/Dash';
import { TrendBadge } from '../ui/TrendBadge';
import { RISK_LEVEL_LABELS } from '../../lib/chart-theme';
import type { RiskExecutiveSummary } from '../../lib/api/risk.api';

export function RiskIndexCard({ summary, onOpenGraph }: { summary: RiskExecutiveSummary; onOpenGraph: () => void }) {
  return (
    <DashCard title="Risk index" onOpen={onOpenGraph} openLabel="Open the risk graph">
      <RadialGauge value={summary.overallScore} label="Project risk index" caption={RISK_LEVEL_LABELS[summary.overallLevel]} />
      <p className="text-xs text-ink-500 text-center mt-4">
        {summary.overallScoreTrendPct === null
          ? 'No trend yet'
          : <TrendBadge pct={summary.overallScoreTrendPct} goodWhen="down" period="over 7 days" />}
      </p>
    </DashCard>
  );
}
