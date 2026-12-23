import { DashCard, Glyph, NoirList } from '../dash/Dash';
import { splitRiskTitle } from '../../lib/risk-title';
import type { Risk, RiskLevel } from '../../lib/api/risk.api';
import { attentionRank, formatDueDate, isOverdue, riskRef } from './riskDisplay';

// Open risks that need someone now (overdue, critical, ownerless...), most urgent first.
export function RiskAttentionCard({ openRisks, ownerNames, onSelectRisk }: {
  openRisks: Risk[];
  ownerNames: Map<string, string>;
  onSelectRisk: (riskId: string) => void;
}) {
  const attention = openRisks
    .filter((r) => r.status !== 'ACCEPTED')
    .map((r) => ({ r, rank: attentionRank(r) }))
    .filter((x) => x.rank <= 4)
    .sort((a, b) => a.rank - b.rank || b.r.score - a.r.score)
    .map((x) => x.r);
  const glyphFor = (level: RiskLevel) => (level === 'CRITICAL' ? 'alert' : level === 'HIGH' ? 'flag' : 'shield') as 'alert' | 'flag' | 'shield';

  return (
    <DashCard
      tone="noir"
      title="Requires attention"
      aside={<span className="text-4xl font-display font-bold tabular-nums text-on-noir">{attention.length}/{openRisks.length}</span>}
      className="xl:row-span-2"
    >
      <NoirList
        empty="Nothing needs attention right now."
        items={attention.slice(0, 7).map((r) => {
          const { subject, source } = splitRiskTitle(r.title);
          return {
          key: r.id,
          title: subject,
          meta: `${source ?? riskRef(r)} · ${isOverdue(r) ? `overdue, ${formatDueDate(r.dueDate)}` : r.ownerId ? (ownerNames.get(r.ownerId) ?? 'Owned') : 'No owner'}`,
          icon: <Glyph name={glyphFor(r.level)} />,
          state: isOverdue(r) || r.level === 'CRITICAL' ? 'flag' : 'idle',
          onClick: () => onSelectRisk(r.id),
          };
        })}
      />
    </DashCard>
  );
}
