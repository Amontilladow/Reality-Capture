// Critical Path Method: forward and backward pass over FS/SS/FF/SF relationships with lag, on each activity's
// calendar. Lag is counted on the predecessor's calendar (the P6 default). Level-of-effort and WBS summary
// activities do not drive other activities. Resource levelling is not applied.
import { DEFAULT_CALENDAR, type ParsedSchedule, type SourceActivity, type SourceRelationship } from '../parsers/schedule-model';
import { toMinutes, toWall, WorkCalendar } from './calendar';

export interface CpmResult {
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  totalFloatH: number;
  freeFloatH: number;
  isCritical: boolean;
}

export interface CpmOutput { results: Map<string, CpmResult>; projectFinish: string | null; warnings: string[] }

const isDriving = (a: SourceActivity) => a.type !== 'loe' && a.type !== 'wbs_summary';

export function runCpm(s: Pick<ParsedSchedule, 'activities' | 'relationships' | 'calendars' | 'dataDate' | 'plannedStart'>): CpmOutput {
  const warnings: string[] = [];
  const calendars = new Map(s.calendars.map((c) => [c.extId, new WorkCalendar(c)]));
  const fallback = calendars.values().next().value ?? new WorkCalendar(DEFAULT_CALENDAR);
  const cal = (a: SourceActivity): WorkCalendar => calendars.get(a.calendarExtId ?? '') ?? fallback;
  const acts = new Map(s.activities.filter(isDriving).map((a) => [a.extId, a]));
  const rels = s.relationships.filter((r) => acts.has(r.predExtId) && acts.has(r.succExtId) && r.predExtId !== r.succExtId);

  const preds = new Map<string, SourceRelationship[]>();
  const succs = new Map<string, SourceRelationship[]>();
  const waiting = new Map<string, number>([...acts.keys()].map((id) => [id, 0]));
  for (const r of rels) {
    (preds.get(r.succExtId) ?? preds.set(r.succExtId, []).get(r.succExtId)!).push(r);
    (succs.get(r.predExtId) ?? succs.set(r.predExtId, []).get(r.predExtId)!).push(r);
    waiting.set(r.succExtId, waiting.get(r.succExtId)! + 1);
  }
  const order: string[] = [...acts.keys()].filter((id) => waiting.get(id) === 0);
  for (let i = 0; i < order.length; i++) {
    for (const r of succs.get(order[i]) ?? []) {
      const n = waiting.get(r.succExtId)! - 1;
      waiting.set(r.succExtId, n);
      if (n === 0) order.push(r.succExtId);
    }
  }
  if (order.length < acts.size) {
    const stuck = [...acts.values()].filter((a) => waiting.get(a.extId)! > 0).slice(0, 5).map((a) => a.code);
    warnings.push(`The logic contains a loop (near ${stuck.join(', ')}); critical path was not calculated.`);
    return { results: new Map(), projectFinish: null, warnings };
  }

  const starts = s.activities.flatMap((a) => [a.actualStart, a.plannedStart]).filter((d): d is string => !!d).map(toMinutes);
  const origin = s.plannedStart ? toMinutes(s.plannedStart) : starts.length ? Math.min(...starts) : 0;
  const dataDate = s.dataDate ? toMinutes(s.dataDate) : null;
  const floor = dataDate ?? origin;

  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const id of order) {
    const a = acts.get(id)!;
    const c = cal(a);
    if (a.actualFinish) {
      const finish = toMinutes(a.actualFinish);
      es.set(id, a.actualStart ? toMinutes(a.actualStart) : finish);
      ef.set(id, finish);
      continue;
    }
    const remaining = a.type === 'task' ? a.remainingDurationH : 0;
    // Earliest point the remaining work can begin.
    let from = floor;
    for (const r of preds.get(id) ?? []) {
      const pc = cal(acts.get(r.predExtId)!);
      const base = r.type === 'FS' || r.type === 'FF' ? ef.get(r.predExtId)! : es.get(r.predExtId)!;
      const at = pc.add(base, r.lagH);
      from = Math.max(from, r.type === 'FS' || r.type === 'SS' ? at : c.add(at, -remaining));
    }
    const cd = a.constraintDate ? toMinutes(a.constraintDate) : null;
    if (cd !== null) {
      if (a.constraintType === 'SNET' || a.constraintType === 'SO') from = Math.max(from, cd);
      if (a.constraintType === 'FNET' || a.constraintType === 'FO') from = Math.max(from, c.add(cd, -remaining));
      if (a.constraintType === 'MS') from = cd;
      if (a.constraintType === 'MF') from = c.add(cd, -remaining);
    }
    // A finish milestone sits at the end of the working time that drives it; other work starts at the next opening.
    const finishMilestone = a.type === 'finish_milestone';
    const begin = finishMilestone ? c.prev(from) : c.next(from);
    es.set(id, a.actualStart ? toMinutes(a.actualStart) : begin);
    ef.set(id, remaining > 0 ? c.add(begin, remaining) : begin);
  }

  const projectFinish = order.length ? Math.max(...order.map((id) => ef.get(id)!)) : null;
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const a = acts.get(id)!;
    const c = cal(a);
    const remaining = a.actualFinish || a.type !== 'task' ? 0 : a.remainingDurationH;
    let until = projectFinish!;
    for (const r of succs.get(id) ?? []) {
      if (acts.get(r.succExtId)!.actualFinish) continue;
      const base = r.type === 'FS' || r.type === 'SS' ? ls.get(r.succExtId)! : lf.get(r.succExtId)!;
      const at = c.add(base, -r.lagH);
      until = Math.min(until, r.type === 'FS' || r.type === 'FF' ? at : c.add(at, remaining));
    }
    const cd = a.constraintDate ? toMinutes(a.constraintDate) : null;
    if (cd !== null) {
      if (a.constraintType === 'FNLT' || a.constraintType === 'FO') until = Math.min(until, cd);
      if (a.constraintType === 'SNLT' || a.constraintType === 'SO') until = Math.min(until, c.add(cd, remaining));
      if (a.constraintType === 'MF') until = cd;
      if (a.constraintType === 'MS') until = c.add(cd, remaining);
    }
    const finish = c.prev(until);
    lf.set(id, finish);
    ls.set(id, remaining > 0 ? c.add(finish, -remaining) : finish);
  }

  const results = new Map<string, CpmResult>();
  for (const id of order) {
    const a = acts.get(id)!;
    const c = cal(a);
    const done = !!a.actualFinish;
    const total = done ? 0 : round(c.between(ef.get(id)!, lf.get(id)!));
    let free: number | null = null;
    for (const r of succs.get(id) ?? []) {
      const pred = r.type === 'FS' || r.type === 'FF' ? ef.get(id)! : es.get(id)!;
      const succ = r.type === 'FS' || r.type === 'SS' ? es.get(r.succExtId)! : ef.get(r.succExtId)!;
      const slack = c.between(c.add(pred, r.lagH), succ);
      free = free === null ? slack : Math.min(free, slack);
    }
    if (free === null) free = c.between(ef.get(id)!, projectFinish!);
    results.set(id, {
      earlyStart: toWall(es.get(id)!), earlyFinish: toWall(ef.get(id)!),
      lateStart: toWall(done ? es.get(id)! : ls.get(id)!), lateFinish: toWall(done ? ef.get(id)! : lf.get(id)!),
      totalFloatH: total, freeFloatH: done ? 0 : round(Math.max(0, free)),
      isCritical: !done && total <= 0,
    });
  }
  return { results, projectFinish: projectFinish === null ? null : toWall(projectFinish), warnings };
}

const round = (n: number) => Math.round(n * 100) / 100;
