import type { Risk, RiskHeatmapCell } from '../../lib/api/risk.api';
import { RiskHeatmap } from './RiskHeatmap';
import { DEFAULT_REGISTER_FILTERS, type RegisterFilters } from './riskDisplay';

export function RiskHeatmapPanel({ cells, allRisks, onSelectRisk, onFilter }: {
  cells: RiskHeatmapCell[] | undefined;
  allRisks: Risk[];
  onSelectRisk: (riskId: string) => void;
  onFilter: (next: RegisterFilters) => void;
}) {
  return (
    <div className="md:col-span-2 xl:col-span-2">
      {cells?.some((c) => c.count > 0) ? (
        <RiskHeatmap
          cells={cells!}
          risks={allRisks}
          onSelectRisk={onSelectRisk}
          onFilterCell={(riskIds, label) => onFilter({ ...DEFAULT_REGISTER_FILTERS, cellRiskIds: riskIds, cellLabel: label })}
        />
      ) : (
        <div className="panel p-6 h-full text-sm text-ink-500">No open risks have a probability and impact assessment yet.</div>
      )}
    </div>
  );
}
