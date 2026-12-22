import type { RiskLevel } from './api/risk.api';
import type { ThemeColors } from './hooks/use-theme-colors';

// One palette for the 0-100 / 4-level automated risk score, shared by the risk
// dashboard, the risk graph and the reports page so a "High" risk is the same
// colour everywhere. The 1-25 Risk Matrix keeps its own 5-level palette in
// RiskIntelligenceSection; never mix the two scales in one place.
export function riskLevelColors(c: ThemeColors): Record<RiskLevel, string> {
  return { LOW: c.ok, MODERATE: c.warn, HIGH: c.high, CRITICAL: c.danger };
}

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', CRITICAL: 'Critical',
};

// Recharts <Tooltip contentStyle> used by every chart in the app.
export function chartTooltipStyle(c: ThemeColors) {
  return { background: c['base-800'], border: `1px solid ${c['base-700']}`, borderRadius: 4, fontSize: 12, color: c['ink-100'] };
}
