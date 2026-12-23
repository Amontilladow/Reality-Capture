import { DashCard } from '../dash/Dash';
import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import type { Risk, RiskMatrixDiscrepancy } from '../../lib/api/risk.api';
import { MATRIX_LEVEL_LABELS, matrixLevelColors } from './riskIntelLabels';

// Risks where the human Probability x Impact level and the AI level disagree.
export function MatrixDiscrepancyCard({ discrepancies, onSelectRisk }: {
  discrepancies: { risk: Risk; discrepancy: RiskMatrixDiscrepancy }[];
  onSelectRisk: (riskId: string) => void;
}) {
  const MATRIX_LEVEL_COLORS = matrixLevelColors(useThemeColors());
  return (
    <DashCard title={`Discrepancies (${discrepancies.length})`}>
      <div className="divide-y divide-base-700/60 -mx-2">
        {discrepancies.map(({ risk: r, discrepancy }) => (
          <button key={r.id} onClick={() => onSelectRisk(r.id)} className="w-full text-left px-2 py-2 rounded-xl hover:bg-base-700/60 transition-colors">
            <span className="block text-sm text-ink-100">{r.title}</span>
            <span className="block text-xs text-ink-500">
              Human <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[r.humanLevel!] }}>{MATRIX_LEVEL_LABELS[r.humanLevel!]}</span>
              {' '}vs AI <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[r.aiLevel!] }}>{MATRIX_LEVEL_LABELS[r.aiLevel!]}</span>
              {' '}({discrepancy.levelGap} apart)
            </span>
          </button>
        ))}
      </div>
    </DashCard>
  );
}
