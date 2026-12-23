import { MobileFold } from '../ui/MobileFold';
import { SectionHeader } from '../ui/SectionHeader';
import type { Risk, RiskCluster } from '../../lib/api/risk.api';
import { LevelBadge, TrendIndicator } from './RiskBadges';

// Top Management Risks
export function TopManagementRisks({ items, onSelectRisk }: { items: Risk[]; onSelectRisk: (riskId: string) => void }) {
  return (
    <MobileFold title="Top management risks" summary={`${items.length} risks to raise with management`}>
    <div className="space-y-2">
      <SectionHeader title="Top management risks" size="sm" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {items.map((r) => (
          <button key={r.id} onClick={() => onSelectRisk(r.id)} className="panel tick-frame p-4 text-left hover:bg-base-700 transition-colors space-y-2">
            <div className="flex items-center justify-between">
              <LevelBadge level={r.level} />
              <span className="text-lg font-semibold tabular-nums text-ink-100">{r.score}</span>
            </div>
            <div className="text-sm text-ink-100 font-medium max-w-measure">{r.title}</div>
            <TrendIndicator trend={r.trend} />
            {r.recommendedAction && (
              <p className="text-xs text-ink-500">Recommended: {r.recommendedAction}</p>
            )}
          </button>
        ))}
      </div>
    </div>
    </MobileFold>
  );
}

// Emerging Risks
export function EmergingRisks({ items, onSelectRisk }: { items: Risk[]; onSelectRisk: (riskId: string) => void }) {
  return (
    <MobileFold title="Emerging risks" summary={`${items.length} new or rising`}>
    <div className="space-y-2">
      <SectionHeader title="Emerging risks" size="sm" />
      <div className="panel tick-frame divide-y divide-base-700/60">
        {items.map((r) => (
          <button key={r.id} onClick={() => onSelectRisk(r.id)} className="w-full flex items-center justify-between px-4 py-4 text-left hover:bg-base-700 transition-colors">
            <div>
              <div className="text-sm text-ink-100">{r.title}</div>
              <div className="text-xs text-ink-500 mt-0">{r.explanation}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-4">
              <span className="text-sm tabular-nums text-ink-300">{r.score}</span>
              <TrendIndicator trend={r.trend} />
            </div>
          </button>
        ))}
      </div>
    </div>
    </MobileFold>
  );
}

// Risk Clusters
export function RiskClusters({ items }: { items: RiskCluster[] }) {
  return (
    <MobileFold title="Risk by location" summary={`${items.length} locations`}>
    <div className="space-y-2">
      <SectionHeader title="Risk concentration by location" size="sm" />
      <div className="panel tick-frame divide-y divide-base-700/60">
        {items.map((c) => (
          <div key={c.location} className="flex items-center justify-between px-4 py-2 text-sm">
            <span className="text-ink-100">{c.location}</span>
            <span className="text-ink-500">{c.connectedRiskCount} connected risk(s) · avg score {c.averageScore}</span>
          </div>
        ))}
      </div>
    </div>
    </MobileFold>
  );
}
