// Schedule quality checks modelled on the DCMA 14-point assessment (the subset that can be judged from one file).
import type { SourceActivity, SourceRelationship } from '../parsers/schedule-model';

export interface HealthCheck { key: string; label: string; count: number; total: number; percent: number; limit: number; passed: boolean; examples: string[] }

export interface HealthInput {
  activities: Array<Pick<SourceActivity, 'extId' | 'code' | 'type' | 'originalDurationH' | 'actualFinish' | 'actualStart' | 'constraintType'> & { totalFloatH: number | null; hoursPerDay: number }>;
  relationships: SourceRelationship[];
  dataDate: string | null;
}

export function scheduleHealth({ activities, relationships, dataDate }: HealthInput): HealthCheck[] {
  const open = activities.filter((a) => !a.actualFinish && a.type !== 'wbs_summary' && a.type !== 'loe');
  const hasPred = new Set(relationships.map((r) => r.succExtId));
  const hasSucc = new Set(relationships.map((r) => r.predExtId));
  const check = (key: string, label: string, bad: string[], total: number, limit: number): HealthCheck => {
    const percent = total ? Math.round((bad.length / total) * 1000) / 10 : 0;
    return { key, label, count: bad.length, total, percent, limit, passed: percent <= limit, examples: bad.slice(0, 10) };
  };
  const codes = (list: typeof open) => list.map((a) => a.code);
  const days = (hours: number, a: { hoursPerDay: number }) => hours / (a.hoursPerDay || 8);
  const relName = new Map(activities.map((a) => [a.extId, a.code]));
  const relLabel = (r: SourceRelationship) => `${relName.get(r.predExtId)} > ${relName.get(r.succExtId)}`;
  return [
    check('logic', 'Missing predecessor or successor', codes(open.filter((a) => !hasPred.has(a.extId) || !hasSucc.has(a.extId))), open.length, 5),
    check('leads', 'Negative lag (leads)', relationships.filter((r) => r.lagH < 0).map(relLabel), relationships.length, 0),
    check('lags', 'Positive lag', relationships.filter((r) => r.lagH > 0).map(relLabel), relationships.length, 5),
    check('fs', 'Relationships other than Finish to Start', relationships.filter((r) => r.type !== 'FS').map(relLabel), relationships.length, 10),
    check('hard_constraints', 'Hard constraints', codes(open.filter((a) => ['SO', 'FO', 'MS', 'MF', 'SNLT', 'FNLT'].includes(a.constraintType ?? ''))), open.length, 5),
    check('high_float', 'Total float over 44 days', codes(open.filter((a) => a.totalFloatH !== null && days(a.totalFloatH, a) > 44)), open.length, 5),
    check('negative_float', 'Negative float', codes(open.filter((a) => a.totalFloatH !== null && a.totalFloatH < 0)), open.length, 0),
    check('high_duration', 'Duration over 44 days', codes(open.filter((a) => days(a.originalDurationH, a) > 44)), open.length, 5),
    check('future_actuals', 'Actual dates after the status date', dataDate ? activities.filter((a) => (a.actualStart ?? '').slice(0, 10) > dataDate.slice(0, 10) || (a.actualFinish ?? '').slice(0, 10) > dataDate.slice(0, 10)).map((a) => a.code) : [], activities.length, 0),
  ];
}
