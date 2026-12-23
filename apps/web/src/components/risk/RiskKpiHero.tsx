import { BigStat, DashHero, Glyph, SegmentBar } from '../dash/Dash';
import { timeAgo } from '../../lib/format';
import type { Risk, RiskExecutiveSummary, RiskLevel } from '../../lib/api/risk.api';
import { DEFAULT_REGISTER_FILTERS, type RegisterFilters } from './riskDisplay';

// The hero KPI strip: open, critical-or-high, overdue and ownerless counts
// (each filters the register below) over the open-risks-by-severity bar.
export function RiskKpiHero({ summary, openRisks, unassignedCount, lastUpdated, projectName, onFilter }: {
  summary: RiskExecutiveSummary;
  openRisks: Risk[];
  unassignedCount: number;
  lastUpdated: string | undefined;
  projectName: string | undefined;
  onFilter: (next: RegisterFilters) => void;
}) {
  const bySeverity = (level: RiskLevel) => openRisks.filter((r) => r.level === level).length;

  return (
    <DashHero
      eyebrow={<>Risk intelligence · updated {lastUpdated ? timeAgo(lastUpdated) : 'never'}</>}
      title={projectName ?? 'Project risk'}
      aside={
        <>
          <BigStat
            value={openRisks.length} label="Open risks" icon={<Glyph name="stack" />}
            onClick={() => onFilter({ ...DEFAULT_REGISTER_FILTERS, activeOnly: true })} actionLabel="Show in the register"
          />
          <BigStat
            value={Number(summary.criticalCount) + Number(summary.highCount)} label="Critical or high" icon={<Glyph name="alert" />}
            onClick={() => onFilter({ ...DEFAULT_REGISTER_FILTERS, levels: ['CRITICAL', 'HIGH'] })} actionLabel="Show in the register"
          />
          <BigStat
            value={summary.overdueCount} label="Overdue" icon={<Glyph name="clock" />}
            onClick={() => onFilter({ ...DEFAULT_REGISTER_FILTERS, overdueOnly: true })} actionLabel="Show in the register"
          />
          <BigStat
            value={unassignedCount} label="Without owner" icon={<Glyph name="user" />}
            onClick={() => onFilter({ ...DEFAULT_REGISTER_FILTERS, owner: 'UNASSIGNED' })} actionLabel="Show in the register"
          />
        </>
      }
    >
      <SegmentBar
        label="Open risks by severity"
        segments={[
          { key: 'CRITICAL', label: 'Critical', value: bySeverity('CRITICAL'), style: 'noir' },
          { key: 'HIGH', label: 'High', value: bySeverity('HIGH'), style: 'sun' },
          { key: 'MODERATE', label: 'Moderate', value: bySeverity('MODERATE'), style: 'stripes' },
          { key: 'LOW', label: 'Low', value: bySeverity('LOW'), style: 'outline' },
        ]}
      />
    </DashHero>
  );
}
