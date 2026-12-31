import {
  clampPct, DEFAULT_CALENDAR, finaliseSchedule, num, ScheduleParseError, toWallClock,
  type ActivityType, type ConstraintType, type ParsedSchedule, type RelationshipType, type SourceCalendar,
} from './schedule-model';

type Row = Record<string, string>;

export function readXerTables(text: string): Map<string, Row[]> {
  const tables = new Map<string, Row[]>();
  let name = '';
  let fields: string[] = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const cells = line.split('\t');
    if (cells[0] === '%T') { name = cells[1]?.trim() ?? ''; tables.set(name, []); fields = []; }
    else if (cells[0] === '%F') fields = cells.slice(1).map((f) => f.trim());
    else if (cells[0] === '%R' && name) {
      const row: Row = {};
      fields.forEach((f, i) => { row[f] = cells[i + 1] ?? ''; });
      tables.get(name)!.push(row);
    }
  }
  return tables;
}

// P6 stores a calendar as nested "(n||key(attrs)(children))" nodes.
interface Node { key: string; attrs: string; children: Node[] }
function readNodes(s: string): Node[] {
  let i = 0;
  const parseList = (): Node[] => {
    const out: Node[] = [];
    while (i < s.length) {
      if (s[i] === ')') return out;
      if (s[i] !== '(') { i++; continue; }
      i++; // node open
      const bars = s.indexOf('||', i);
      if (bars < 0) return out;
      i = bars + 2;
      const open = s.indexOf('(', i);
      if (open < 0) return out;
      const key = s.slice(i, open).trim();
      const close = s.indexOf(')', open + 1);
      if (close < 0) return out;
      const attrs = s.slice(open + 1, close);
      i = close + 1;
      let children: Node[] = [];
      while (i < s.length && s[i] !== ')') {
        if (s[i] === '(') { i++; children = parseList(); i++; } else i++;
      }
      i++; // node close
      out.push({ key, attrs, children });
    }
    return out;
  };
  return parseList();
}
const findNode = (nodes: Node[], key: string): Node | undefined => {
  for (const n of nodes) {
    if (n.key === key) return n;
    const hit = findNode(n.children, key);
    if (hit) return hit;
  }
  return undefined;
};

/** Excel serial day number (as P6 writes calendar exceptions) to YYYY-MM-DD. */
export const serialToDate = (serial: number): string => new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);

export function parseXerCalendar(row: Row): SourceCalendar | null {
  const data = (row.clndr_data ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ');
  const nodes = readNodes(data);
  const week = findNode(nodes, 'DaysOfWeek');
  if (!week) return null;
  // P6 numbers days 1 = Sunday .. 7 = Saturday; a day with no work periods has no children.
  const weekdays = week.children.filter((d) => d.children.length > 0).map((d) => Number(d.key) - 1).filter((d) => d >= 0 && d <= 6);
  if (!weekdays.length) return null;
  const holidays: string[] = [];
  const extraDays: string[] = [];
  for (const ex of findNode(nodes, 'Exceptions')?.children ?? []) {
    const serial = Number(/d\|(\d+)/.exec(ex.attrs)?.[1]);
    if (!serial) continue;
    const date = serialToDate(serial);
    const worked = ex.children.length > 0;
    const isWorkday = weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    if (!worked) holidays.push(date);
    else if (!isWorkday) extraDays.push(date);
  }
  return { extId: row.clndr_id, name: row.clndr_name, hoursPerDay: num(row.day_hr_cnt) || 8, weekdays, holidays, extraDays };
}

const TYPES: Record<string, ActivityType> = {
  TT_Task: 'task', TT_Rsrc: 'task', TT_Mile: 'start_milestone', TT_FinMile: 'finish_milestone', TT_LOE: 'loe', TT_WBS: 'wbs_summary',
};
const CONSTRAINTS: Record<string, ConstraintType> = {
  CS_MSOA: 'SNET', CS_MSOB: 'SNLT', CS_MEOA: 'FNET', CS_MEOB: 'FNLT', CS_MSO: 'SO', CS_MEO: 'FO', CS_MANDSTART: 'MS', CS_MANDFIN: 'MF', CS_ALAP: 'ALAP',
};
const RELS: Record<string, RelationshipType> = { PR_FS: 'FS', PR_SS: 'SS', PR_FF: 'FF', PR_SF: 'SF' };

export function parseXer(text: string): ParsedSchedule {
  if (!text.startsWith('ERMHDR')) throw new ScheduleParseError('This is not a Primavera P6 XER file (it does not start with ERMHDR).');
  const t = readXerTables(text);
  const tasks = t.get('TASK') ?? [];
  if (!tasks.length) throw new ScheduleParseError('The XER file has no TASK table, so there are no activities to import.');
  const warnings: string[] = [];

  const count = new Map<string, number>();
  for (const r of tasks) count.set(r.proj_id, (count.get(r.proj_id) ?? 0) + 1);
  const [projId] = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (count.size > 1) warnings.push(`The file holds ${count.size} projects; only the one with the most activities was imported.`);
  const project = (t.get('PROJECT') ?? []).find((p) => p.proj_id === projId);
  const mine = tasks.filter((r) => r.proj_id === projId);

  const calendars: SourceCalendar[] = [];
  const used = new Set(mine.map((r) => r.clndr_id));
  for (const row of (t.get('CALENDAR') ?? []).filter((c) => used.has(c.clndr_id))) {
    const cal = parseXerCalendar(row);
    if (cal) calendars.push(cal);
    else {
      calendars.push({ ...DEFAULT_CALENDAR, extId: row.clndr_id, name: row.clndr_name, hoursPerDay: num(row.day_hr_cnt) || 8 });
      warnings.push(`Calendar "${row.clndr_name}" has no readable work week; Monday to Friday is assumed.`);
    }
  }

  const wbsRows = (t.get('PROJWBS') ?? []).filter((w) => w.proj_id === projId);
  const wbsIds = new Set(wbsRows.map((w) => w.wbs_id));
  const assignments = (t.get('TASKRSRC') ?? []).filter((a) => a.proj_id === projId || !a.proj_id).map((a) => ({
    activityExtId: a.task_id, resourceExtId: a.rsrc_id, units: num(a.target_qty), cost: num(a.target_cost),
  }));
  const resourceIds = new Set(assignments.map((a) => a.resourceExtId));
  if (t.has('UDFVALUE')) warnings.push('User-defined fields are not imported; the original file is kept.');
  if (t.has('ACTVCODE')) warnings.push('Activity codes are not imported; the original file is kept.');

  return finaliseSchedule({
    source: 'p6_xer',
    projectName: project?.proj_short_name || 'P6 schedule',
    dataDate: toWallClock(project?.last_recalc_date),
    plannedStart: toWallClock(project?.plan_start_date),
    calendars,
    wbs: wbsRows.map((w) => ({
      extId: w.wbs_id,
      parentExtId: wbsIds.has(w.parent_wbs_id) ? w.parent_wbs_id : null,
      code: w.wbs_short_name, name: w.wbs_name, seq: num(w.seq_num),
    })),
    activities: mine.map((r) => {
      const original = num(r.target_drtn_hr_cnt);
      const remaining = num(r.remain_drtn_hr_cnt);
      const actualFinish = toWallClock(r.act_end_date);
      let pct = actualFinish ? 100 : num(r.phys_complete_pct);
      if (!actualFinish && r.complete_pct_type === 'CP_Drtn' && original > 0) pct = (1 - remaining / original) * 100;
      return {
        extId: r.task_id, code: r.task_code, name: r.task_name,
        wbsExtId: r.wbs_id || null, calendarExtId: r.clndr_id || null,
        type: TYPES[r.task_type] ?? 'task',
        originalDurationH: original, remainingDurationH: actualFinish ? 0 : remaining,
        plannedStart: toWallClock(r.target_start_date) ?? toWallClock(r.early_start_date),
        plannedFinish: toWallClock(r.target_end_date) ?? toWallClock(r.early_end_date),
        actualStart: toWallClock(r.act_start_date), actualFinish,
        srcEarlyStart: toWallClock(r.early_start_date), srcEarlyFinish: toWallClock(r.early_end_date),
        srcTotalFloatH: r.total_float_hr_cnt === '' || r.total_float_hr_cnt === undefined ? null : num(r.total_float_hr_cnt),
        pct: clampPct(pct),
        constraintType: CONSTRAINTS[r.cstr_type] ?? null, constraintDate: toWallClock(r.cstr_date),
      };
    }),
    relationships: (t.get('TASKPRED') ?? []).map((r) => ({
      predExtId: r.pred_task_id, succExtId: r.task_id, type: RELS[r.pred_type] ?? 'FS', lagH: num(r.lag_hr_cnt),
    })),
    resources: (t.get('RSRC') ?? []).filter((r) => resourceIds.has(r.rsrc_id)).map((r) => ({ extId: r.rsrc_id, name: r.rsrc_name || r.rsrc_short_name })),
    assignments,
    warnings,
  });
}
