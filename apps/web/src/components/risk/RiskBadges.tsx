import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import { riskLevelColors, RISK_LEVEL_LABELS } from '../../lib/chart-theme';
import type { Risk, RiskLevel } from '../../lib/api/risk.api';

export function LevelBadge({ level }: { level: RiskLevel }) {
  const color = riskLevelColors(useThemeColors())[level];
  return (
    <span
      className="inline-flex items-center gap-2 px-2 py-0 rounded text-xs font-semibold"
      style={{ color, backgroundColor: `${color}22` }}
    >
      {RISK_LEVEL_LABELS[level]}
    </span>
  );
}

export function TrendIndicator({ trend }: { trend: Risk['trend'] }) {
  if (trend === 'INCREASING') return <span className="text-danger text-xs">↑ Increasing</span>;
  if (trend === 'DECREASING') return <span className="text-ok text-xs">↓ Decreasing</span>;
  if (trend === 'NEW') return <span className="text-ink-500 text-xs">● New</span>;
  return <span className="text-ink-500 text-xs">→ Stable</span>;
}
