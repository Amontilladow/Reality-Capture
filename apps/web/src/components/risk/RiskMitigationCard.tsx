import { DashCard, SegmentBar } from '../dash/Dash';
import type { Risk, RiskStatus } from '../../lib/api/risk.api';
import { DEFAULT_REGISTER_FILTERS, type RegisterFilters } from './riskDisplay';

// Share of all risks resolved or closed, with the status split.
export function RiskMitigationCard({ allRisks, mitigationRatePct, onFilter }: {
  allRisks: Risk[];
  mitigationRatePct: number | null;
  onFilter: (next: RegisterFilters) => void;
}) {
  const statusGroup = (statuses: RiskStatus[]) => allRisks.filter((r) => statuses.includes(r.status)).length;

  return (
    <DashCard
      title="Mitigation"
      aside={<span className="text-4xl font-display font-bold tabular-nums text-ink-100">{mitigationRatePct ?? 0}%</span>}
    >
      <p className="text-xs text-ink-500 -mt-2">of all risks resolved or closed</p>
      <div className="mt-auto pt-6 space-y-6">
        <SegmentBar
          label="All risks by status"
          segments={[
            { key: 'open', label: 'Open', value: statusGroup(['DETECTED', 'ACTIVE', 'ESCALATED']), style: 'sun' },
            { key: 'mitigating', label: 'Mitigating', value: statusGroup(['MITIGATION_IN_PROGRESS', 'MONITORING', 'ACCEPTED']), style: 'noir' },
            { key: 'resolved', label: 'Resolved', value: statusGroup(['RESOLVED', 'CLOSED']), style: 'outline' },
          ]}
        />
        <button
          onClick={() => onFilter({ ...DEFAULT_REGISTER_FILTERS, statuses: ['RESOLVED', 'CLOSED'] })}
          className="text-xs text-ink-300 hover:text-ink-100 underline underline-offset-2"
        >
          Show resolved risks
        </button>
      </div>
    </DashCard>
  );
}
