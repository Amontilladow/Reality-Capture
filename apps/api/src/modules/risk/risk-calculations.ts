import type { RiskLevel, RiskMatrixLevel } from '@engineeringos/types';
import type { RiskRow } from './risk-catalog';
import type { RiskService } from './risk.service';

// ── Pure context-building functions (exported for direct unit testing) ─────

// Each level up weighs twice as much as the one below it; a project
// dominated by a handful of CRITICAL risks should read as far riskier than
// the same count of LOW ones, which a flat average of 0-100 scores could
// easily wash out (ten LOW risks at 5 and one CRITICAL at 90 averages to
// 12.7; barely distinguishable from "no real risk here"). This is still
// a plain weighted average of the SAME real 0-100 scores already computed
// by the deterministic engine, never a fabricated or AI-guessed number,
// and it stays within [0,100] by construction.
const PROJECT_RISK_INDEX_LEVEL_WEIGHT: Record<RiskLevel, number> = { LOW: 1, MODERATE: 2, HIGH: 4, CRITICAL: 8 };

/** The Project Risk Index (brief section 19/Phase 22): a severity-weighted average of open risks' automated scores, never their Risk Matrix (1-25) scores; the two scales are never mixed (see RiskRow's own comment). 0 when there are no open risks; never a fabricated non-zero baseline. */
export function computeProjectRiskIndex(openRisks: { score: number; level: RiskLevel }[]): number {
  if (openRisks.length === 0) return 0;
  const weightedSum = openRisks.reduce((sum, r) => sum + r.score * PROJECT_RISK_INDEX_LEVEL_WEIGHT[r.level], 0);
  const weightTotal = openRisks.reduce((sum, r) => sum + PROJECT_RISK_INDEX_LEVEL_WEIGHT[r.level], 0);
  return Math.round(weightedSum / weightTotal);
}

/**
 * The Project Risk Index over time, measured the same way as the live index
 * (computeProjectRiskIndex), so the trend chart ends on the number the
 * gauge shows. For each day that has at least one real snapshot, every risk
 * that was open at the end of that day contributes its latest snapshot as of
 * then; a day with no snapshot is left out, never interpolated. Today is the
 * live index over the risks open now, replacing any snapshot bucket for
 * today, because resolving or closing a risk writes no snapshot and the
 * chart would otherwise end on a stale number.
 * Dates are UTC calendar days (YYYY-MM-DD).
 */
export function computeRiskIndexTrend(
  snapshots: { riskId: string; score: number; level: RiskLevel; snapshotAt: string | Date }[],
  risks: Pick<RiskRow, 'id' | 'status' | 'score' | 'level' | 'firstDetectedAt' | 'resolvedAt' | 'closedAt'>[],
  since: Date,
  now: Date,
): { date: string; averageScore: number }[] {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const time = (v: string | Date | null | undefined) => (v ? new Date(v).getTime() : null);
  const today = day(now);
  const sorted = [...snapshots].sort((a, b) => new Date(a.snapshotAt).getTime() - new Date(b.snapshotAt).getTime());
  const days = [...new Set(sorted.filter((s) => new Date(s.snapshotAt) >= since).map((s) => day(new Date(s.snapshotAt))))]
    .filter((d) => d !== today);
  const riskById = new Map(risks.map((r) => [r.id, r]));
  const openAt = (r: (typeof risks)[number], end: number) => {
    const first = time(r.firstDetectedAt);
    const resolved = time(r.resolvedAt);
    const closed = time(r.closedAt);
    if (first !== null && first > end) return false;
    if (resolved !== null && resolved <= end) return false;
    if (closed !== null && closed <= end) return false;
    return true;
  };

  const points = days.map((d) => {
    const end = new Date(`${d}T23:59:59.999Z`).getTime();
    const latest = new Map<string, { score: number; level: RiskLevel }>();
    for (const s of sorted) {
      if (new Date(s.snapshotAt).getTime() > end) break;
      latest.set(s.riskId, { score: s.score, level: s.level });
    }
    const open = [...latest.entries()]
      .filter(([id]) => { const r = riskById.get(id); return r ? openAt(r, end) : false; })
      .map(([, v]) => v);
    return { date: d, averageScore: computeProjectRiskIndex(open) };
  });

  const liveOpen = risks.filter((r) => r.status !== 'RESOLVED' && r.status !== 'CLOSED');
  points.push({ date: today, averageScore: computeProjectRiskIndex(liveOpen) });
  return points;
}

// The same "material change" threshold recalculateForNode() already uses
// live when setting trend INCREASING/DECREASING vs STABLE; reused here,
// not reinvented, so a risk bucketed WORSENED here would also show
// trend='INCREASING' if recalculated right now.
const MATERIAL_SCORE_DELTA = 5;

/**
 * Pure bucketing for the Risk Movement section (brief Phase 3): given every
 * risk on the project, the window start, and each open-and-old-enough
 * risk's score as of that window start (from risk_snapshots, looked up by
 * the caller), sorts them into emerged/worsened/improved/resolved/
 * unresolved. No DB access and no scoring logic of its own; it only reads
 * fields the engine already computed (score, status, firstDetectedAt,
 * resolvedAt, closedAt) and the caller's own snapshot lookup, so it can be
 * tested with plain fixtures.
 */
export function classifyRiskMovement(
  risks: Pick<RiskRow, 'id' | 'score' | 'status' | 'firstDetectedAt' | 'resolvedAt' | 'closedAt'>[],
  since: Date,
  priorScoreById: Map<string, number>,
) {
  const isOpen = (status: RiskRow['status']) => status !== 'RESOLVED' && status !== 'CLOSED';
  const openRisks = risks.filter(r => isOpen(r.status));

  const emerged = openRisks.filter(r => new Date(r.firstDetectedAt) >= since);

  const resolvedDuringPeriod = risks.filter(r => {
    if (isOpen(r.status)) return false;
    const at = r.status === 'RESOLVED' ? r.resolvedAt : r.closedAt;
    return Boolean(at) && new Date(at!) >= since;
  });

  const worsened: { risk: typeof risks[number]; deltaScore: number }[] = [];
  const improved: { risk: typeof risks[number]; deltaScore: number }[] = [];
  const unresolved: typeof risks = [];

  for (const risk of openRisks) {
    if (new Date(risk.firstDetectedAt) >= since) continue; // already counted as emerged
    const priorScore = priorScoreById.get(risk.id);
    if (priorScore === undefined) continue; // no snapshot this far back: not enough data to classify, never guessed
    const deltaScore = risk.score - priorScore;
    if (deltaScore >= MATERIAL_SCORE_DELTA) worsened.push({ risk, deltaScore });
    else if (deltaScore <= -MATERIAL_SCORE_DELTA) improved.push({ risk, deltaScore });
    else unresolved.push(risk);
  }

  worsened.sort((a, b) => b.deltaScore - a.deltaScore);
  improved.sort((a, b) => a.deltaScore - b.deltaScore);

  return { emerged, worsened, improved, resolvedDuringPeriod, unresolved };
}

/** The one number/level actually shown as "the" risk on the Risk Matrix: an explicit override, else human judgment, else the AI score (brief sections 11-12). */
export function computeFinalMatrix(
  input: { humanScore: number | null; humanLevel: RiskMatrixLevel | null; aiScore: number | null; aiLevel: RiskMatrixLevel | null },
  override?: { score: number; level: RiskMatrixLevel } | null,
): { finalScore: number | null; finalLevel: RiskMatrixLevel | null } {
  if (override) return { finalScore: override.score, finalLevel: override.level };
  if (input.humanScore != null && input.humanLevel != null) return { finalScore: input.humanScore, finalLevel: input.humanLevel };
  return { finalScore: input.aiScore, finalLevel: input.aiLevel };
}

type ExecutiveSummary = Awaited<ReturnType<RiskService['getExecutiveSummary']>>;
type RiskCluster = { location: string; connectedRiskCount: number; averageScore: number };
type EvidenceWithNode = Awaited<ReturnType<RiskService['getEvidenceWithNodes']>>[number];
type RiskChainResult = Awaited<ReturnType<RiskService['getRiskChain']>>;

export function buildRiskBriefingContext(summary: ExecutiveSummary, topRisks: RiskRow[], clusters: RiskCluster[]): string {
  const lines: string[] = [];
  lines.push(`Overall risk score: ${summary.overallScore}/100 (${summary.overallLevel})`);
  if (summary.overallScoreTrendPct !== null) {
    lines.push(`7-day trend: ${summary.overallScoreTrendPct > 0 ? '+' : ''}${summary.overallScoreTrendPct}%`);
  }
  lines.push(`Open risks: ${summary.totalOpenRisks} (Critical: ${summary.criticalCount}, High: ${summary.highCount}, Increasing: ${summary.increasingCount}, Overdue items: ${summary.overdueCount})`);
  if (topRisks.length > 0) {
    lines.push('Top risks:');
    topRisks.forEach((r, i) => lines.push(`${i + 1}. [${r.level}, ${r.score}] ${r.title} (trend: ${r.trend.toLowerCase()})`));
  } else {
    lines.push('No open risks currently recorded.');
  }
  if (clusters.length > 0) {
    lines.push('Risk clusters (locations with concentrated open risk):');
    clusters.forEach(c => lines.push(`- ${c.location}: ${c.connectedRiskCount} connected risks, average score ${c.averageScore}`));
  } else {
    lines.push('No risk clusters detected.');
  }
  return lines.join('\n');
}

export function buildRiskExplanationContext(risk: RiskRow, evidence: EvidenceWithNode[], chain: RiskChainResult): string {
  const lines: string[] = [];
  lines.push(`Risk: ${risk.title}`);
  lines.push(`Category: ${risk.category}${risk.discipline ? ` | Discipline: ${risk.discipline}` : ''}${risk.locationLabel ? ` | Location: ${risk.locationLabel}` : ''}`);
  lines.push(`Score: ${risk.score}/100 (${risk.level}) | Trend: ${risk.trend} | Confidence: ${risk.confidenceLevel}${risk.confidenceReason ? ` (${risk.confidenceReason})` : ''}`);
  lines.push(`Factors: Probability ${risk.probability}, Impact ${risk.impact}, Exposure ${risk.exposure}, Dependency ${risk.dependency}, Urgency ${risk.urgency}, Recurrence ${risk.recurrence}`);
  if (risk.explanation) lines.push(`Deterministic explanation (already computed -- do not contradict): ${risk.explanation}`);
  if (risk.recommendedAction) lines.push(`Recommended action (already determined -- restate, don't replace): ${risk.recommendedAction}`);
  if (evidence.length > 0) {
    lines.push('Evidence:');
    for (const e of evidence) {
      if (e.node) lines.push(`- ${e.role}: ${e.node.nodeType} — ${e.node.label}`);
    }
  }
  if (chain.steps.length > 1) {
    const chainText = chain.steps.map((s, i) => {
      if (i === 0) return s.label;
      const inferredNote = s.confidence !== null && s.confidence !== undefined && s.confidence < 1
        ? ` (inferred, ${Math.round((s.confidence ?? 0) * 100)}%)` : '';
      return `${s.relationshipFromPrevious}${inferredNote} -> ${s.label}`;
    }).join(' ');
    lines.push(`Risk chain: ${chainText}`);
  }
  return lines.join('\n');
}
