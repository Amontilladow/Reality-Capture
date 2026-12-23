import { RISK_LEVEL_LABELS } from '../../lib/chart-theme';
import type { ThemeColors } from '../../lib/hooks/use-theme-colors';
import type { Risk, RiskExecutiveSummary, RiskMatrixLevel, RiskStatus } from '../../lib/api/risk.api';

// Risk levels map onto the theme's status ladder: ok (low), warn
// (moderate/medium), high (rust, for High and Very High) and danger
// (critical): all tokens, so they follow the brown palette and dark mode.
// Every other color below comes from useThemeColors() (resolves the same
// --rc-* custom properties every Tailwind utility class in the app
// resolves): built as functions of the resolved colors, called once per
// component via useThemeColors(), rather than module-level constants, so
// every chart and badge here re-renders with the right colors when the
// theme changes.
// The API reports a missing data source as "Not available" / "Not
// connected; ..." (RiskService.getDataAvailability).
export const connected = (status: string) => !/^not (available|connected)/i.test(status);

export const STATUS_LABELS: Record<RiskStatus, string> = {
  DETECTED: 'Detected', ACTIVE: 'Active', MITIGATION_IN_PROGRESS: 'Mitigation in progress',
  MONITORING: 'Monitoring', ACCEPTED: 'Accepted', ESCALATED: 'Escalated',
  RESOLVED: 'Resolved', CLOSED: 'Closed',
};

// Risk Matrix (1-25, 5-level): deliberately a different palette/label set
// from riskLevelColors()/RISK_LEVEL_LABELS above, which belong to the 0-100/4-level
// deterministic engine score. Never mix the two scales in one place.
export function matrixLevelColors(colors: ThemeColors): Record<RiskMatrixLevel, string> {
  return { LOW: colors.ok, MEDIUM: colors.warn, HIGH: colors.high, VERY_HIGH: colors.high, CRITICAL: colors.danger };
}
export const MATRIX_LEVEL_LABELS: Record<RiskMatrixLevel, string> = {
  LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', VERY_HIGH: 'Very High', CRITICAL: 'Critical',
};
export const PROBABILITY_LABELS: Record<number, string> = {
  1: '1 - Rare', 2: '2 - Unlikely', 3: '3 - Possible', 4: '4 - Likely', 5: '5 - Almost Certain',
};
export const IMPACT_LABELS: Record<number, string> = {
  1: '1 - Negligible', 2: '2 - Minor', 3: '3 - Moderate', 4: '4 - Major', 5: '5 - Severe',
};

// Plain-language summary paragraph for the dashboard's Summary card.
export function buildBriefing(summary: RiskExecutiveSummary, topRisks: Risk[], clusters: { location: string; connectedRiskCount: number }[]): string {
  const parts: string[] = [];
  parts.push(`Overall project risk is currently ${summary.overallScore}/100 (${RISK_LEVEL_LABELS[summary.overallLevel].toLowerCase()}).`);
  if (summary.overallScoreTrendPct !== null) {
    parts.push(`This is ${summary.overallScoreTrendPct > 0 ? 'up' : 'down'} ${Math.abs(summary.overallScoreTrendPct)}% over the last 7 days.`);
  }
  if (summary.criticalCount > 0) {
    parts.push(`${summary.criticalCount} critical risk${summary.criticalCount === 1 ? '' : 's'} require${summary.criticalCount === 1 ? 's' : ''} management attention.`);
  }
  if (topRisks[0]) {
    parts.push(`The highest-scoring risk is "${topRisks[0].title}" (${topRisks[0].score}/100).`);
  }
  if (clusters[0]) {
    parts.push(`The highest concentration of connected risk is currently at ${clusters[0].location} (${clusters[0].connectedRiskCount} connected items).`);
  }
  if (summary.overdueCount > 0) {
    parts.push(`${summary.overdueCount} risk-linked item${summary.overdueCount === 1 ? ' is' : 's are'} already overdue.`);
  }
  return parts.join(' ');
}
