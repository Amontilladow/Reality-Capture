// Synthetic schedule and BOQ inputs shared by the NEXUS specs. Not real project data.
import ExcelJS from 'exceljs';

const table = (name: string, fields: string[], rows: string[][]) =>
  [`%T\t${name}`, `%F\t${fields.join('\t')}`, ...rows.map((r) => `%R\t${r.join('\t')}`)].join('\r\n');

const workDay = (n: number) => `(0||${n}()((0||0(s|08:00|f|16:00)())))`;
const restDay = (n: number) => `(0||${n}()())`;
/** Monday to Friday, with 7 Jan 2026 (Excel serial 46029) as a holiday. */
export const CALENDAR_DATA = `(0||CalendarData()((0||DaysOfWeek()(${restDay(1)}${[2, 3, 4, 5, 6].map(workDay).join('')}${restDay(7)}))(0||Exceptions()((0||0(d|46029)())))))`;

/**
 * A(5d) -> B(3d) -> M(finish milestone); A -> C(1d) -> M. Data date Monday 5 Jan 2026, 7 Jan a holiday.
 * So A runs 5 to 12 Jan, B 13 to 15 Jan and C has 2 days of float.
 */
export function sampleXer(options: { bHours?: number } = {}): string {
  const task = (id: string, code: string, name: string, type: string, hours: number, float = '') =>
    [id, 'P1', 'W2', 'CAL', code, name, type, 'TK_NotStart', String(hours), String(hours), float, '2026-01-05 08:00', '2026-01-12 16:00', ''];
  return [
    'ERMHDR\t19.12\t2026-01-05',
    table('PROJECT', ['proj_id', 'proj_short_name', 'last_recalc_date', 'plan_start_date'], [['P1', 'DEMO', '2026-01-05 08:00', '2026-01-05 08:00']]),
    table('CALENDAR', ['clndr_id', 'clndr_name', 'day_hr_cnt', 'clndr_data'], [['CAL', '5-day', '8', CALENDAR_DATA]]),
    table('PROJWBS', ['wbs_id', 'proj_id', 'parent_wbs_id', 'wbs_short_name', 'wbs_name', 'seq_num'], [['W1', 'P1', '', 'DEMO', 'Demo project', '1'], ['W2', 'P1', 'W1', 'STR', 'Structure', '2']]),
    table('TASK',
      ['task_id', 'proj_id', 'wbs_id', 'clndr_id', 'task_code', 'task_name', 'task_type', 'status_code', 'target_drtn_hr_cnt', 'remain_drtn_hr_cnt', 'total_float_hr_cnt', 'target_start_date', 'target_end_date', 'act_start_date'],
      [
        task('1', 'A1000', 'Foundations', 'TT_Task', 40, '0'),
        task('2', 'A1010', 'Columns', 'TT_Task', options.bHours ?? 24, '0'),
        task('3', 'A1020', 'Drainage', 'TT_Task', 8, '16'),
        task('4', 'M1000', 'Structure complete', 'TT_FinMile', 0, '0'),
      ]),
    table('TASKPRED', ['task_id', 'pred_task_id', 'pred_type', 'lag_hr_cnt'], [['2', '1', 'PR_FS', '0'], ['3', '1', 'PR_FS', '0'], ['4', '2', 'PR_FS', '0'], ['4', '3', 'PR_FS', '0']]),
    '%E',
  ].join('\r\n');
}

export async function sampleBoq(rows: Array<[string, string, string, number | string, number]>): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Concrete');
  sheet.addRow(['Priced bill of quantities']);
  sheet.addRow(['Item', 'Description', 'Unit', 'Qty', 'Rate', 'Amount']);
  sheet.addRow(['', 'Substructure']);
  rows.forEach(([item, description, unit, qty, rate], i) => sheet.addRow([item, description, unit, qty, rate, { formula: `D${i + 4}*E${i + 4}`, result: Number(qty) * rate }]));
  return Buffer.from(await book.xlsx.writeBuffer());
}
