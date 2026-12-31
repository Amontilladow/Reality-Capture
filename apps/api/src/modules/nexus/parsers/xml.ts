import { XMLParser } from 'fast-xml-parser';
import {
  clampPct, finaliseSchedule, num, ScheduleParseError, toWallClock,
  type ActivityType, type ConstraintType, type ParsedSchedule, type RelationshipType, type SourceCalendar,
} from './schedule-model';

/* eslint-disable @typescript-eslint/no-explicit-any -- parsed XML is untyped by nature */
const list = (v: any): any[] => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const str = (v: any): string => (v === undefined || v === null || typeof v === 'object' ? '' : String(v));

function readXml(text: string): any {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ScheduleParseError('XML files with a DOCTYPE or entity declarations are not accepted.');
  try {
    return new XMLParser({ ignoreAttributes: true, parseTagValue: false, removeNSPrefix: true }).parse(text);
  } catch {
    throw new ScheduleParseError('The XML file could not be read.');
  }
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const P6_TYPES: Record<string, ActivityType> = {
  'Start Milestone': 'start_milestone', 'Finish Milestone': 'finish_milestone', 'Level of Effort': 'loe', 'WBS Summary': 'wbs_summary',
};
const P6_RELS: Record<string, RelationshipType> = { 'Finish to Start': 'FS', 'Start to Start': 'SS', 'Finish to Finish': 'FF', 'Start to Finish': 'SF' };
const P6_CONSTRAINTS: Record<string, ConstraintType> = {
  'Start On': 'SO', 'Start On or Before': 'SNLT', 'Start On or After': 'SNET', 'Finish On': 'FO', 'Finish On or Before': 'FNLT',
  'Finish On or After': 'FNET', 'Mandatory Start': 'MS', 'Mandatory Finish': 'MF', 'As Late As Possible': 'ALAP',
};

function p6Calendar(c: any): SourceCalendar {
  const weekdays = list(c.StandardWorkWeek?.StandardWorkHours)
    .filter((d) => list(d.WorkTime).some((w) => str(w?.Start) !== ''))
    .map((d) => DAY_NAMES.indexOf(str(d.DayOfWeek)))
    .filter((d) => d >= 0);
  const holidays: string[] = [];
  const extraDays: string[] = [];
  for (const h of list(c.HolidayOrExceptions?.HolidayOrException)) {
    const date = str(h.Date).slice(0, 10);
    if (!date) continue;
    if (list(h.WorkTime).some((w) => str(w?.Start) !== '')) extraDays.push(date);
    else holidays.push(date);
  }
  return {
    extId: str(c.ObjectId), name: str(c.Name), hoursPerDay: num(c.HoursPerDay) || 8,
    weekdays: weekdays.length ? weekdays : [1, 2, 3, 4, 5], holidays, extraDays,
  };
}

export function parseP6Xml(text: string): ParsedSchedule {
  const root = readXml(text).APIBusinessObjects;
  if (!root) throw new ScheduleParseError('This is not a Primavera P6 XML export (no APIBusinessObjects element).');
  const projects = list(root.Project);
  if (!projects.length) throw new ScheduleParseError('The P6 XML file contains no project.');
  const warnings: string[] = [];
  const project = [...projects].sort((a, b) => list(b.Activity).length - list(a.Activity).length)[0];
  if (projects.length > 1) warnings.push(`The file holds ${projects.length} projects; only the one with the most activities was imported.`);
  if (root.BaselineProject || project.BaselineProject) warnings.push('Baselines inside the XML are not imported; approve a revision as the baseline instead.');

  const assignments = list(project.ResourceAssignment).map((a) => ({
    activityExtId: str(a.ActivityObjectId), resourceExtId: str(a.ResourceObjectId), units: num(a.PlannedUnits), cost: num(a.PlannedCost),
  })).filter((a) => a.resourceExtId);
  const used = new Set(assignments.map((a) => a.resourceExtId));
  const wbsRows = list(project.WBS);
  const wbsIds = new Set(wbsRows.map((w) => str(w.ObjectId)));

  return finaliseSchedule({
    source: 'p6_xml',
    projectName: str(project.Name) || str(project.Id) || 'P6 schedule',
    dataDate: toWallClock(project.DataDate),
    plannedStart: toWallClock(project.PlannedStartDate),
    calendars: [...list(root.Calendar), ...list(project.Calendar)].map(p6Calendar),
    wbs: wbsRows.map((w) => ({
      extId: str(w.ObjectId), parentExtId: wbsIds.has(str(w.ParentObjectId)) ? str(w.ParentObjectId) : null,
      code: str(w.Code), name: str(w.Name), seq: num(w.SequenceNumber),
    })),
    activities: list(project.Activity).map((a) => {
      const original = num(a.PlannedDuration);
      const actualFinish = toWallClock(a.ActualFinishDate);
      // P6 writes PercentComplete as a fraction of 1.
      const pct = actualFinish ? 100 : num(a.PercentComplete) * 100;
      return {
        extId: str(a.ObjectId), code: str(a.Id), name: str(a.Name),
        wbsExtId: str(a.WBSObjectId) || null, calendarExtId: str(a.CalendarObjectId) || null,
        type: P6_TYPES[str(a.Type)] ?? 'task',
        originalDurationH: original,
        remainingDurationH: actualFinish ? 0 : str(a.RemainingDuration) === '' ? original : num(a.RemainingDuration),
        plannedStart: toWallClock(a.PlannedStartDate) ?? toWallClock(a.StartDate),
        plannedFinish: toWallClock(a.PlannedFinishDate) ?? toWallClock(a.FinishDate),
        actualStart: toWallClock(a.ActualStartDate), actualFinish,
        srcEarlyStart: toWallClock(a.EarlyStartDate) ?? toWallClock(a.StartDate),
        srcEarlyFinish: toWallClock(a.EarlyFinishDate) ?? toWallClock(a.FinishDate),
        srcTotalFloatH: str(a.TotalFloat) === '' ? null : num(a.TotalFloat),
        pct: clampPct(pct),
        constraintType: P6_CONSTRAINTS[str(a.PrimaryConstraintType)] ?? null,
        constraintDate: toWallClock(a.PrimaryConstraintDate),
      };
    }),
    relationships: list(project.Relationship).map((r) => ({
      predExtId: str(r.PredecessorActivityObjectId), succExtId: str(r.SuccessorActivityObjectId),
      type: P6_RELS[str(r.Type)] ?? 'FS', lagH: num(r.Lag),
    })),
    resources: list(root.Resource).filter((r) => used.has(str(r.ObjectId))).map((r) => ({ extId: str(r.ObjectId), name: str(r.Name) })),
    assignments,
    warnings,
  });
}

// MS Project: PT40H30M0S.
const isoHours = (v: any): number => {
  const m = /^PT(\d+)H(\d+)M/.exec(str(v));
  return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
};
const MSP_RELS: RelationshipType[] = ['FF', 'FS', 'SF', 'SS'];
const MSP_CONSTRAINTS: Record<string, ConstraintType> = { '1': 'ALAP', '2': 'MS', '3': 'MF', '4': 'SNET', '5': 'SNLT', '6': 'FNET', '7': 'FNLT' };

export function parseMspXml(text: string): ParsedSchedule {
  const root = readXml(text).Project;
  if (!root?.Tasks) throw new ScheduleParseError('This is not a Microsoft Project XML export (no Project/Tasks element).');
  const hoursPerDay = num(root.MinutesPerDay) / 60 || 8;
  const calendars: SourceCalendar[] = list(root.Calendars?.Calendar).map((c) => {
    const days = list(c.WeekDays?.WeekDay);
    const working = days.filter((d) => num(d.DayType) >= 1 && str(d.DayWorking) === '1').map((d) => num(d.DayType) - 1);
    const holidays = list(c.Exceptions?.Exception).filter((e) => str(e.DayWorking) === '0').map((e) => str(e.TimePeriod?.FromDate).slice(0, 10)).filter(Boolean);
    return { extId: str(c.UID), name: str(c.Name), hoursPerDay, weekdays: working.length ? working : [1, 2, 3, 4, 5], holidays, extraDays: [] };
  });
  const projectCalendar = str(root.CalendarUID) || null;
  const tasks = list(root.Tasks.Task).filter((t) => str(t.UID) !== '0' && str(t.Name) !== '' && str(t.IsNull) !== '1');
  const wbs: ParsedSchedule['wbs'] = [];
  const activities: ParsedSchedule['activities'] = [];
  const relationships: ParsedSchedule['relationships'] = [];
  const stack: Array<{ level: number; id: string }> = [];
  let summaryLinks = 0;
  tasks.forEach((t, seq) => {
    const level = num(t.OutlineLevel);
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].id : null;
    if (str(t.Summary) === '1') {
      wbs.push({ extId: str(t.UID), parentExtId: parent, code: str(t.WBS) || str(t.OutlineNumber), name: str(t.Name), seq });
      stack.push({ level, id: str(t.UID) });
      summaryLinks += list(t.PredecessorLink).length;
      return;
    }
    const duration = isoHours(t.Duration);
    const actualFinish = toWallClock(t.ActualFinish);
    const constraint = MSP_CONSTRAINTS[str(t.ConstraintType)] ?? null;
    activities.push({
      extId: str(t.UID), code: str(t.ID) || str(t.UID), name: str(t.Name), wbsExtId: parent,
      calendarExtId: str(t.CalendarUID) && str(t.CalendarUID) !== '-1' ? str(t.CalendarUID) : projectCalendar,
      type: str(t.Milestone) === '1' || duration === 0 ? 'finish_milestone' : 'task',
      originalDurationH: duration,
      remainingDurationH: actualFinish ? 0 : str(t.RemainingDuration) ? isoHours(t.RemainingDuration) : duration,
      plannedStart: toWallClock(t.Start), plannedFinish: toWallClock(t.Finish),
      actualStart: toWallClock(t.ActualStart), actualFinish,
      srcEarlyStart: toWallClock(t.EarlyStart), srcEarlyFinish: toWallClock(t.EarlyFinish),
      // Total slack is in tenths of a minute.
      srcTotalFloatH: str(t.TotalSlack) === '' ? null : num(t.TotalSlack) / 600,
      pct: clampPct(num(t.PercentComplete)),
      constraintType: constraint, constraintDate: toWallClock(t.ConstraintDate),
    });
    for (const p of list(t.PredecessorLink)) {
      relationships.push({
        predExtId: str(p.PredecessorUID), succExtId: str(t.UID),
        type: MSP_RELS[num(p.Type === undefined ? 1 : p.Type)] ?? 'FS', lagH: num(p.LinkLag) / 600,
      });
    }
  });
  const warnings = ['Microsoft Project resources and assignments are not imported; the original file is kept.'];
  if (summaryLinks) warnings.push(`${summaryLinks} relationship(s) on summary tasks are not imported.`);
  return finaliseSchedule({
    source: 'msp_xml', projectName: str(root.Title) || str(root.Name) || 'MS Project schedule',
    dataDate: toWallClock(root.StatusDate), plannedStart: toWallClock(root.StartDate),
    calendars, wbs, activities, relationships, resources: [], assignments: [], warnings,
  });
}
