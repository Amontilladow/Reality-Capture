import { parseScheduleFile } from './parsers';
import { parseXerCalendar } from './parsers/xer';
import { runCpm } from './engine/cpm';
import { toMinutes, toWall, WorkCalendar } from './engine/calendar';
import { scheduleHealth } from './engine/health';
import { plannedFraction, plannedPercent } from './engine/progress';
import { parseBoqWorkbook } from './boq/boq-xlsx';
import { itemQuantity, measureElements, unitWarning, type Adjustment, type MappedElement } from './qs/measure';
import { DEFAULT_CALENDAR, type SourceActivity } from './parsers/schedule-model';
import { CALENDAR_DATA, sampleBoq, sampleXer } from './test-fixtures';

const activity = (extId: string, hours: number, extra: Partial<SourceActivity> = {}): SourceActivity => ({
  extId, code: extId, name: extId, wbsExtId: null, calendarExtId: null, type: 'task', originalDurationH: hours, remainingDurationH: hours,
  plannedStart: null, plannedFinish: null, actualStart: null, actualFinish: null, srcEarlyStart: null, srcEarlyFinish: null,
  srcTotalFloatH: null, pct: 0, constraintType: null, constraintDate: null, ...extra,
});
const network = (activities: SourceActivity[], relationships: Array<[string, string, 'FS' | 'SS' | 'FF' | 'SF', number?]>) => runCpm({
  activities, calendars: [DEFAULT_CALENDAR], dataDate: '2026-01-05 08:00', plannedStart: null,
  relationships: relationships.map(([predExtId, succExtId, type, lagH = 0]) => ({ predExtId, succExtId, type, lagH })),
});

describe('NEXUS schedule import', () => {
  it('reads an XER calendar with its holiday', () => {
    const c = parseXerCalendar({ clndr_id: '1', clndr_name: 'x', day_hr_cnt: '8', clndr_data: CALENDAR_DATA })!;
    expect(c.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(c.holidays).toEqual(['2026-01-07']);
  });

  it('preserves Activity IDs, WBS and relationships from XER', () => {
    const s = parseScheduleFile('demo.xer', Buffer.from(sampleXer()));
    expect(s.activities.map((a) => a.code)).toEqual(['A1000', 'A1010', 'A1020', 'M1000']);
    expect(s.relationships).toHaveLength(4);
    expect(s.wbs.find((w) => w.code === 'STR')!.parentExtId).toBe('W1');
    expect(s.dataDate).toBe('2026-01-05 08:00');
  });

  it('reads P6 XML, converting fraction progress and relationship names', () => {
    const xml = `<?xml version="1.0"?><APIBusinessObjects><Project><Name>Tower</Name><DataDate>2026-01-05T08:00:00</DataDate>
      <Activity><ObjectId>1</ObjectId><Id>A1</Id><Name>Dig</Name><PlannedDuration>16</PlannedDuration><PercentComplete>0.5</PercentComplete><Type>Task Dependent</Type></Activity>
      <Activity><ObjectId>2</ObjectId><Id>A2</Id><Name>Pour</Name><PlannedDuration>8</PlannedDuration><Type>Task Dependent</Type></Activity>
      <Relationship><PredecessorActivityObjectId>1</PredecessorActivityObjectId><SuccessorActivityObjectId>2</SuccessorActivityObjectId><Type>Start to Start</Type><Lag>8</Lag></Relationship>
    </Project></APIBusinessObjects>`;
    const s = parseScheduleFile('p.xml', Buffer.from(xml));
    expect(s.source).toBe('p6_xml');
    expect(s.activities[0]).toMatchObject({ code: 'A1', pct: 50, originalDurationH: 16 });
    expect(s.relationships).toEqual([{ predExtId: '1', succExtId: '2', type: 'SS', lagH: 8 }]);
  });

  it('reads MS Project XML summary tasks as WBS', () => {
    const xml = `<Project><Title>MSP</Title><Tasks>
      <Task><UID>1</UID><ID>1</ID><Name>Phase</Name><Summary>1</Summary><OutlineLevel>1</OutlineLevel></Task>
      <Task><UID>2</UID><ID>2</ID><Name>Work</Name><OutlineLevel>2</OutlineLevel><Duration>PT16H0M0S</Duration></Task>
      <Task><UID>3</UID><ID>3</ID><Name>Done</Name><OutlineLevel>2</OutlineLevel><Duration>PT0H0M0S</Duration><PredecessorLink><PredecessorUID>2</PredecessorUID><Type>1</Type></PredecessorLink></Task>
    </Tasks></Project>`;
    const s = parseScheduleFile('m.xml', Buffer.from(xml));
    expect(s.wbs.map((w) => w.name)).toEqual(['Phase']);
    expect(s.activities.map((a) => [a.code, a.wbsExtId, a.type])).toEqual([['2', '1', 'task'], ['3', '1', 'finish_milestone']]);
    expect(s.relationships[0].type).toBe('FS');
  });

  it('refuses files it cannot read rather than importing part of them', () => {
    expect(() => parseScheduleFile('x.mpp', Buffer.from('x'))).toThrow(/mpp/);
    expect(() => parseScheduleFile('x.xer', Buffer.from('not xer'))).toThrow(/ERMHDR/);
    expect(() => parseScheduleFile('x.xml', Buffer.from('<!DOCTYPE a [<!ENTITY b "c">]><Project/>'))).toThrow(/DOCTYPE/);
  });
});

describe('NEXUS critical path', () => {
  it('counts working time across weekends and holidays', () => {
    const c = new WorkCalendar({ ...DEFAULT_CALENDAR, holidays: ['2026-01-12'] });
    expect(toWall(c.add(toMinutes('2026-01-09 08:00'), 16))).toBe('2026-01-13 16:00');
    expect(c.between(toMinutes('2026-01-09 16:00'), toMinutes('2026-01-13 16:00'))).toBe(8);
    expect(toWall(c.add(toMinutes('2026-01-13 16:00'), -16))).toBe('2026-01-09 08:00');
  });

  it.each([
    ['FS', 0, '2026-01-07 08:00', '2026-01-07 16:00'],
    ['FS', 8, '2026-01-08 08:00', '2026-01-08 16:00'],
    ['SS', 8, '2026-01-06 08:00', '2026-01-06 16:00'],
    ['FF', 8, '2026-01-07 08:00', '2026-01-07 16:00'],
  ] as const)('%s with %sh lag', (type, lag, start, finish) => {
    const { results } = network([activity('A', 16), activity('B', 8)], [['A', 'B', type, lag]]);
    expect(results.get('B')).toMatchObject({ earlyStart: start, earlyFinish: finish });
  });

  it('gives float to the shorter path and honours a start constraint', () => {
    const { results, projectFinish } = network([activity('A', 40), activity('B', 8), activity('C', 8, { constraintType: 'SNET', constraintDate: '2026-01-07 08:00' })], []);
    expect(projectFinish).toBe('2026-01-09 16:00');
    expect(results.get('B')).toMatchObject({ totalFloatH: 32, isCritical: false });
    expect(results.get('C')).toMatchObject({ earlyStart: '2026-01-07 08:00', totalFloatH: 16 });
  });

  it('reports a logic loop instead of inventing dates', () => {
    const out = network([activity('A', 8), activity('B', 8)], [['A', 'B', 'FS'], ['B', 'A', 'FS']]);
    expect(out.results.size).toBe(0);
    expect(out.warnings[0]).toMatch(/loop/);
  });

  it('flags missing logic and leads in the health check', () => {
    const checks = scheduleHealth({
      dataDate: null,
      activities: [activity('A', 8), activity('B', 8)].map((a) => ({ ...a, totalFloatH: 0, hoursPerDay: 8 })),
      relationships: [{ predExtId: 'A', succExtId: 'B', type: 'FS', lagH: -8 }],
    });
    expect(checks.find((c) => c.key === 'logic')).toMatchObject({ count: 2, passed: false });
    expect(checks.find((c) => c.key === 'leads')).toMatchObject({ count: 1, passed: false });
  });

  it('spreads planned progress over planned dates, weighted', () => {
    const a = { code: 'A', weight: 1, pct: 0, plannedStart: '2026-01-01', plannedFinish: '2026-01-10' };
    expect(plannedFraction(a, '2026-01-05')).toBe(0.5);
    expect(plannedPercent([a, { ...a, code: 'B', weight: 3, plannedStart: '2026-02-01', plannedFinish: '2026-02-02' }], '2026-01-31')).toBe(25);
  });
});

describe('NEXUS BOQ and measurement', () => {
  it('reads priced items and sections from Excel', async () => {
    const { rows, warnings } = await parseBoqWorkbook(await sampleBoq([['1.1', 'Concrete', 'm3', 10, 250]]));
    expect(rows).toEqual([{ itemNo: '1.1', description: 'Concrete', unit: 'm3', quantity: 10, rate: 250, amount: 2500, section: 'Substructure', trade: null, rowNo: 4 }]);
    expect(warnings).toEqual([]);
  });

  it('rejects the whole file when a row cannot be read', async () => {
    await expect(parseBoqWorkbook(await sampleBoq([['1.1', 'A', 'm3', 1, 1], ['1.1', 'B', 'm3', 'ten', 1]]))).rejects.toThrow(/not imported/);
    await expect(parseBoqWorkbook(Buffer.from('junk'))).rejects.toThrow(/xlsx/);
  });

  const element: MappedElement = { seriesId: 's', ifcGuid: 'g', quantityName: 'NetVolume', value: 10, present: true, unit: 'm3' };
  const adjustment: Adjustment = { seriesId: 's', ifcGuid: 'g', quantityName: 'NetVolume', originalQty: 10, adjustedQty: 7, status: 'approved' };

  it('applies factor, deduction and addition after approved adjustments only', () => {
    expect(itemQuantity(measureElements([element], [adjustment]), { factor: 2, deduction: 1, addition: 0.5 })).toBe(13.5);
    expect(measureElements([element], [{ ...adjustment, status: 'pending' }])[0]).toMatchObject({ state: 'under_review', measured: 10 });
    expect(measureElements([element], [{ ...adjustment, status: 'rejected' }])[0].state).toBe('mapped');
    expect(measureElements([{ ...element, value: 11 }], [adjustment])[0]).toMatchObject({ state: 'superseded', measured: 11 });
    expect(itemQuantity([], { factor: 1, deduction: 0, addition: 5 })).toBeNull();
  });

  it('warns when model units are unknown or differ from the BOQ', () => {
    expect(unitWarning('m3', ['m3'], 1)).toBeNull();
    expect(unitWarning('m3', ['mm3'], 1)).toMatch(/mm3/);
    expect(unitWarning('m3', ['mm3'], 1e-9)).toBeNull();
    expect(unitWarning('m3', [null], 1)).toMatch(/units/);
  });
});
