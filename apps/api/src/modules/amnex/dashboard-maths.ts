// The command centre's arithmetic, kept free of the database so it can be checked on its own.
import {
  INCIDENT_TYPES, LOST_TIME_TYPES, RECORDABLE_TYPES, riskBand, riskScore, RISK_BANDS,
  type AmnexDashboard, type AmnexRate, type FindingSeverity, type IncidentType, type RiskBand, type RiskMatrix,
} from '@engineeringos/types';

export interface DashIncident { type: IncidentType; severity: number; lostDays: number; month: string; date?: string; contractorId: string | null }
export interface DashHazard { kind: 'hazard' | 'observation'; status: string; likelihood: number; severity: number; residualLikelihood: number | null; residualSeverity: number | null; month: string; contractorId: string | null }
export interface DashAction { status: string; priority: FindingSeverity; contractorId: string | null; ageDays: number; overdue: boolean; closedMonth: string | null; closedOnTime: boolean | null }
export interface DashInspection { status: string; passCount: number; failCount: number; month: string; contractorId: string | null }
export interface DashHours { month: string; contractorId: string | null; hours: number }

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  while (out.length < 120) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    if (month > to) break;
    out.push(month);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return out;
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** The band a hazard stands at today: its residual rating once approved, otherwise its initial one. */
export function currentBand(h: Pick<DashHazard, 'status' | 'likelihood' | 'severity' | 'residualLikelihood' | 'residualSeverity'>, matrix: RiskMatrix): RiskBand {
  const approved = h.status === 'approved' && h.residualLikelihood != null && h.residualSeverity != null;
  return riskBand(approved ? riskScore(h.residualLikelihood!, h.residualSeverity!) : riskScore(h.likelihood, h.severity), matrix);
}

/**
 * A frequency rate, only when every month of the period has man-hours: a part-filled denominator would overstate the rate.
 */
export function rate(count: number, per: number, months: string[], hoursByMonth: Map<string, number>, blocked: string | null): AmnexRate {
  if (blocked) return { value: null, unavailable: blocked };
  const missing = months.filter((m) => !hoursByMonth.get(m));
  if (missing.length) {
    const named = missing.slice(0, 3).join(', ') + (missing.length > 3 ? ` and ${missing.length - 3} more` : '');
    return { value: null, unavailable: `Man-hours are missing for ${named}.` };
  }
  const hours = months.reduce((sum, m) => sum + hoursByMonth.get(m)!, 0);
  return { value: Math.round((count * per * 100) / hours) / 100, unavailable: null };
}

export function buildDashboard(input: {
  from: string; to: string; matrix: RiskMatrix; today?: string; contractorId?: string; placeFiltered: boolean;
  contractors: { id: string; name: string }[];
  incidents: DashIncident[]; hazards: DashHazard[]; actions: DashAction[]; inspections: DashInspection[]; hours: DashHours[];
}): AmnexDashboard {
  const months = monthsBetween(input.from, input.to);
  const lastLostTime = input.incidents.filter((i) => LOST_TIME_TYPES.includes(i.type) && i.date).map((i) => i.date!).sort().at(-1);
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const inPeriod = (m: string | null) => m != null && m >= input.from && m <= input.to;
  const incidents = input.incidents.filter((i) => inPeriod(i.month));
  const hazardsInPeriod = input.hazards.filter((h) => inPeriod(h.month));
  const inspections = input.inspections.filter((i) => inPeriod(i.month));
  const open = input.hazards.filter((h) => h.status !== 'closed');
  const openActions = input.actions.filter((a) => a.status !== 'closed');
  const closed = input.actions.filter((a) => inPeriod(a.closedMonth));

  const hoursByMonth = new Map<string, number>();
  for (const h of input.hours) {
    if (h.contractorId === (input.contractorId ?? null)) hoursByMonth.set(h.month, h.hours);
  }
  const blocked = input.placeFiltered ? 'Man-hours are recorded for the whole project, not for a location or area.' : null;
  const recordable = incidents.filter((i) => RECORDABLE_TYPES.includes(i.type)).length;
  const lostTime = incidents.filter((i) => LOST_TIME_TYPES.includes(i.type)).length;

  const byBand = Object.fromEntries(RISK_BANDS.map((b) => [b, 0])) as Record<RiskBand, number>;
  for (const h of open) byBand[currentBand(h, input.matrix)] += 1;

  const byType = INCIDENT_TYPES.map((type) => ({ type, count: incidents.filter((i) => i.type === type).length })).filter((r) => r.count);
  const bySeverity = [1, 2, 3, 4, 5].map((severity) => ({ severity, count: incidents.filter((i) => i.severity === severity).length }));

  const checks = inspections.filter((i) => i.status === 'submitted' || i.status === 'approved');
  const passed = checks.reduce((s, i) => s + i.passCount, 0);
  const failed = checks.reduce((s, i) => s + i.failCount, 0);

  const buckets: [string, number, number][] = [['0–7 days', 0, 7], ['8–30 days', 8, 30], ['31–90 days', 31, 90], ['Over 90 days', 91, Infinity]];

  return {
    period: { from: input.from, to: input.to },
    daysSinceLostTime: lastLostTime ? Math.max(0, Math.round((Date.parse(today) - Date.parse(lastLostTime)) / 86_400_000)) : null,
    incidents: {
      total: incidents.length,
      nearMisses: incidents.filter((i) => i.type === 'near_miss').length,
      lostTime,
      recordable,
      environmental: incidents.filter((i) => i.type === 'environmental').length,
      lostDays: incidents.reduce((s, i) => s + i.lostDays, 0),
    },
    byType,
    bySeverity,
    trir: rate(recordable, 200_000, months, hoursByMonth, blocked),
    ltifr: rate(lostTime, 1_000_000, months, hoursByMonth, blocked),
    manHours: blocked ? null : months.reduce<number | null>((sum, m) => (hoursByMonth.get(m) ? (sum ?? 0) + hoursByMonth.get(m)! : sum), null),
    hazards: {
      open: open.length,
      highRisk: byBand.high + byBand.critical,
      observations: hazardsInPeriod.filter((h) => h.kind === 'observation').length,
      byBand,
    },
    actions: {
      open: openActions.length,
      overdue: openActions.filter((a) => a.overdue).length,
      pendingVerification: openActions.filter((a) => a.status === 'pending_verification').length,
      closedInPeriod: closed.length,
      closedOnTime: closed.filter((a) => a.closedOnTime).length,
      ageing: buckets.map(([bucket, lo, hi]) => ({ bucket, count: openActions.filter((a) => a.ageDays >= lo && a.ageDays <= hi).length })),
    },
    inspections: {
      submitted: inspections.filter((i) => i.status === 'submitted').length,
      approved: inspections.filter((i) => i.status === 'approved').length,
      drafts: inspections.filter((i) => i.status === 'draft' || i.status === 'returned').length,
      passRate: passed + failed ? Math.round((passed / (passed + failed)) * 100) : null,
    },
    contractors: input.contractors
      .map((c) => ({
        contractorId: c.id,
        name: c.name,
        incidents: incidents.filter((i) => i.contractorId === c.id).length,
        openHazards: open.filter((h) => h.contractorId === c.id).length,
        openActions: openActions.filter((a) => a.contractorId === c.id).length,
        overdueActions: openActions.filter((a) => a.contractorId === c.id && a.overdue).length,
        failedChecks: checks.filter((i) => i.contractorId === c.id).reduce((s, i) => s + i.failCount, 0),
      }))
      .filter((c) => c.incidents + c.openHazards + c.openActions + c.failedChecks > 0),
    trend: months.map((month) => ({
      month,
      incidents: incidents.filter((i) => i.month === month).length,
      nearMisses: incidents.filter((i) => i.month === month && i.type === 'near_miss').length,
      observations: hazardsInPeriod.filter((h) => h.month === month && h.kind === 'observation').length,
      inspections: checks.filter((i) => i.month === month).length,
    })),
  };
}
