// 4D: the state of each linked element on a date, from its activities. Pure functions.
import type { NexusSimulationActivity } from '@engineeringos/types';

export type SimulationMode = 'planned' | 'actual' | 'variance';
export type ElementState = 'not_started' | 'in_progress' | 'complete' | 'delayed';

export const STATE_COLORS: Record<ElementState, string> = { not_started: '#8a94a6', in_progress: '#f4b400', complete: '#1f9d63', delayed: '#c8102e' };
export const STATE_LABELS: Record<ElementState, string> = { not_started: 'Not started', in_progress: 'In progress', complete: 'Complete', delayed: 'Delayed' };

const RANK: Record<ElementState, number> = { not_started: 0, in_progress: 1, complete: 2, delayed: 3 };
const day = (d: string | null) => d?.slice(0, 10) ?? null;

function planned(a: NexusSimulationActivity, date: string): ElementState {
  const s = day(a.plannedStart);
  const f = day(a.plannedFinish);
  if (f && date >= f) return 'complete';
  return s && date >= s ? 'in_progress' : 'not_started';
}

/** What has really happened by `date`; nothing is known after the status date. */
function actual(a: NexusSimulationActivity, date: string): ElementState {
  const s = day(a.actualStart);
  const f = day(a.actualFinish);
  if (f && date >= f) return 'complete';
  return (s && date >= s) || (!s && a.pct > 0) ? 'in_progress' : 'not_started';
}

export function activityState(a: NexusSimulationActivity, date: string, mode: SimulationMode, dataDate: string | null): ElementState {
  if (mode === 'planned') return planned(a, date);
  const status = day(dataDate);
  const known = status && date > status ? status : date;
  const done = actual(a, known);
  if (mode === 'actual') return done;
  return RANK[planned(a, known)] > RANK[done] ? 'delayed' : done;
}

/**
 * One state per element. An element is complete only when all of its activities are; any delayed activity marks
 * it delayed, and any started one marks it in progress.
 */
export function elementStates(activities: NexusSimulationActivity[], date: string, mode: SimulationMode, dataDate: string | null): Map<string, ElementState> {
  const perElement = new Map<string, ElementState[]>();
  for (const a of activities) {
    const state = activityState(a, date, mode, dataDate);
    for (const guid of a.guids) (perElement.get(guid) ?? perElement.set(guid, []).get(guid)!).push(state);
  }
  return new Map([...perElement].map(([guid, states]) => [
    guid,
    states.includes('delayed') ? 'delayed'
      : states.every((s) => s === 'complete') ? 'complete'
        : states.some((s) => s !== 'not_started') ? 'in_progress' : 'not_started',
  ]));
}

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** First planned start to last planned or actual finish. */
export function simulationRange(activities: NexusSimulationActivity[]): { from: string; to: string } | null {
  const dates = activities.flatMap((a) => [a.plannedStart, a.plannedFinish, a.actualStart, a.actualFinish]).map(day).filter((d): d is string => !!d).sort();
  return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null;
}
