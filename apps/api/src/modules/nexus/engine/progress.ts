// Planned versus actual progress, revision comparison and the 4D state of an activity. Pure functions.
export interface ProgressActivity {
  code: string;
  /** Budgeted cost when the schedule is cost loaded, otherwise original duration. */
  weight: number;
  plannedStart: string | null;
  plannedFinish: string | null;
  pct: number;
}

const day = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000;

/** Share of an activity that should be done by the end of `date`, spread evenly over its planned calendar days. */
export function plannedFraction(a: Pick<ProgressActivity, 'plannedStart' | 'plannedFinish'>, date: string): number {
  if (!a.plannedStart || !a.plannedFinish) return 0;
  const s = day(a.plannedStart);
  const f = day(a.plannedFinish);
  const d = day(date);
  if (d >= f) return 1;
  if (d < s) return 0;
  return (d - s + 1) / (f - s + 1);
}

function weighted(activities: ProgressActivity[], value: (a: ProgressActivity) => number): number {
  const total = activities.reduce((n, a) => n + a.weight, 0);
  if (!total) return 0;
  return Math.round((activities.reduce((n, a) => n + a.weight * value(a), 0) / total) * 1000) / 10;
}

export const plannedPercent = (activities: ProgressActivity[], date: string) => weighted(activities, (a) => plannedFraction(a, date));
export const actualPercent = (activities: ProgressActivity[]) => weighted(activities, (a) => a.pct / 100);

/** Monthly planned cumulative percentage from the baseline dates. */
export function plannedCurve(activities: ProgressActivity[]): Array<{ date: string; planned: number }> {
  const starts = activities.map((a) => a.plannedStart).filter((d): d is string => !!d).sort();
  const finishes = activities.map((a) => a.plannedFinish).filter((d): d is string => !!d).sort();
  if (!starts.length || !finishes.length) return [];
  const out: Array<{ date: string; planned: number }> = [];
  const last = finishes[finishes.length - 1].slice(0, 10);
  let [y, m] = starts[0].split('-').map(Number);
  for (let i = 0; i < 600; i++) {
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.push({ date: end, planned: plannedPercent(activities, end) });
    if (end >= last) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export interface ComparableActivity { code: string; name: string; originalDurationH: number; earlyStart: string | null; earlyFinish: string | null; predecessors: string[] }
export interface RevisionDiff {
  added: string[];
  removed: string[];
  changed: Array<{ code: string; name: string; fields: string[]; finishFrom: string | null; finishTo: string | null }>;
}

export function compareRevisions(from: ComparableActivity[], to: ComparableActivity[]): RevisionDiff {
  const before = new Map(from.map((a) => [a.code, a]));
  const after = new Set(to.map((a) => a.code));
  const changed: RevisionDiff['changed'] = [];
  const added: string[] = [];
  for (const b of to) {
    const a = before.get(b.code);
    if (!a) { added.push(b.code); continue; }
    const fields: string[] = [];
    if (a.name !== b.name) fields.push('description');
    if (a.originalDurationH !== b.originalDurationH) fields.push('duration');
    if (a.earlyStart !== b.earlyStart) fields.push('start');
    if (a.earlyFinish !== b.earlyFinish) fields.push('finish');
    if ([...a.predecessors].sort().join() !== [...b.predecessors].sort().join()) fields.push('logic');
    if (fields.length) changed.push({ code: b.code, name: b.name, fields, finishFrom: a.earlyFinish, finishTo: b.earlyFinish });
  }
  return { added, removed: from.filter((a) => !after.has(a.code)).map((a) => a.code), changed };
}
