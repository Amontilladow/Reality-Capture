import { ColumnBars, DashCard } from '../dash/Dash';
import type { RiskByGroup } from '../../lib/api/risk.api';
import { DEFAULT_REGISTER_FILTERS, disciplineLabel, type RegisterFilters } from './riskDisplay';

// Open risks by discipline, top eight; a column filters the register.
export function RiskDisciplineCard({ byDiscipline, onFilter }: { byDiscipline: RiskByGroup[] | undefined; onFilter: (next: RegisterFilters) => void }) {
  const disciplineRows = [...(byDiscipline ?? [])]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((d) => {
      const label = disciplineLabel(d.discipline);
      return { key: d.discipline ?? 'UNSPECIFIED', label, short: label.length > 5 ? label.slice(0, 3) : label, value: d.count };
    });

  return (
    <DashCard title="By discipline">
      <ColumnBars
        title="Open risks by discipline"
        unit="open risks"
        data={disciplineRows}
        focalKey={disciplineRows[0]?.key}
        onSelect={(d) => onFilter({ ...DEFAULT_REGISTER_FILTERS, discipline: d, activeOnly: true })}
        selectLabel="Filter the register to"
      />
    </DashCard>
  );
}
