// The one shape every schedule source (P6 XER, P6 XML, MS Project XML) is normalised into.
// Dates are wall-clock strings 'YYYY-MM-DD HH:mm' exactly as the source wrote them; no time-zone conversion.

export type ScheduleSource = 'p6_xer' | 'p6_xml' | 'msp_xml';
export type RelationshipType = 'FS' | 'SS' | 'FF' | 'SF';
export type ActivityType = 'task' | 'start_milestone' | 'finish_milestone' | 'loe' | 'wbs_summary';
export type ConstraintType = 'SNET' | 'SNLT' | 'FNET' | 'FNLT' | 'SO' | 'FO' | 'MS' | 'MF' | 'ALAP';

export interface SourceCalendar {
  extId: string;
  name: string;
  hoursPerDay: number;
  /** 0 = Sunday .. 6 = Saturday. */
  weekdays: number[];
  holidays: string[];
  extraDays: string[];
}
export interface SourceWbs { extId: string; parentExtId: string | null; code: string; name: string; seq: number }
export interface SourceActivity {
  extId: string;
  /** The planner's Activity ID, preserved verbatim; identity across revisions. */
  code: string;
  name: string;
  wbsExtId: string | null;
  calendarExtId: string | null;
  type: ActivityType;
  originalDurationH: number;
  remainingDurationH: number;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  srcEarlyStart: string | null;
  srcEarlyFinish: string | null;
  srcTotalFloatH: number | null;
  pct: number;
  constraintType: ConstraintType | null;
  constraintDate: string | null;
}
export interface SourceRelationship { predExtId: string; succExtId: string; type: RelationshipType; lagH: number }
export interface SourceResource { extId: string; name: string }
export interface SourceAssignment { activityExtId: string; resourceExtId: string; units: number; cost: number }

export interface ParsedSchedule {
  source: ScheduleSource;
  projectName: string;
  dataDate: string | null;
  plannedStart: string | null;
  calendars: SourceCalendar[];
  wbs: SourceWbs[];
  activities: SourceActivity[];
  relationships: SourceRelationship[];
  resources: SourceResource[];
  assignments: SourceAssignment[];
  /** Everything that was dropped or approximated on import; shown to the user. */
  warnings: string[];
}

export class ScheduleParseError extends Error {}

export const DEFAULT_CALENDAR: SourceCalendar = {
  extId: '__default__', name: 'Default (Mon-Fri, 8h)', hoursPerDay: 8, weekdays: [1, 2, 3, 4, 5], holidays: [], extraDays: [],
};

export function toWallClock(value: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(String(value ?? '').trim());
  return m ? `${m[1]} ${m[2] ?? '00:00'}` : null;
}

export function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export const clampPct = (n: number): number => Math.min(100, Math.max(0, n));

export const MAX_ACTIVITIES = 30_000;

/** Checks every source must pass: unique Activity IDs and relationships that point at real activities. */
export function finaliseSchedule(s: ParsedSchedule): ParsedSchedule {
  if (!s.activities.length) throw new ScheduleParseError('The file contains no activities.');
  if (s.activities.length > MAX_ACTIVITIES) throw new ScheduleParseError(`The schedule has more than ${MAX_ACTIVITIES} activities.`);
  const codes = new Set<string>();
  for (const a of s.activities) {
    if (!a.code) throw new ScheduleParseError(`Activity "${a.name}" has no Activity ID.`);
    if (codes.has(a.code)) throw new ScheduleParseError(`Activity ID "${a.code}" appears more than once.`);
    codes.add(a.code);
  }
  const ids = new Set(s.activities.map((a) => a.extId));
  const before = s.relationships.length;
  s.relationships = s.relationships.filter((r) => ids.has(r.predExtId) && ids.has(r.succExtId));
  if (s.relationships.length < before) {
    s.warnings.push(`${before - s.relationships.length} relationship(s) to activities outside this project were not imported.`);
  }
  if (!s.calendars.length) {
    s.calendars = [DEFAULT_CALENDAR];
    s.warnings.push('The file has no calendar; a Monday to Friday, 8 hour calendar is assumed.');
  }
  return s;
}
