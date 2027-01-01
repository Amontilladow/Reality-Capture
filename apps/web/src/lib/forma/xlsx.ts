import type { Design } from './design';
import { quantities } from './quantities';
import type { Project } from './types';

/** Bill of quantities, cutting list, checks and prop loads as one workbook. */
export async function writeXlsx(p: Project, d: Design): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, headers: string[], widths: number[], rows: (string | number)[][]) => {
    const ws = wb.addWorksheet(name);
    ws.addRow([`${p.name} - NOT FOR CONSTRUCTION until checked and approved by an engineer`]).font = { bold: true };
    ws.addRow([]);
    ws.addRow(headers).font = { bold: true };
    rows.forEach((r) => ws.addRow(r));
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    ws.views = [{ state: 'frozen', ySplit: 3 }];
  };
  const { boq, cutting } = quantities(p, d);
  sheet('BOQ', ['Item', 'Size', 'Quantity', 'Unit'], [48, 44, 12, 10], boq.map((l) => [l.item, l.size, l.quantity, l.unit]));
  sheet('Cutting list', ['Member', 'Stock (m)', 'Cuts (m)', 'Pieces of stock'], [32, 12, 50, 16], cutting.map((c) => [c.member, c.stock, c.cuts.map((v) => v.toFixed(2)).join(' + '), c.count]));
  sheet('Checks', ['Group', 'Check', 'Result', 'Ratio', 'Detail'], [12, 48, 14, 8, 90], d.checks.map((c) => [c.group, c.name, c.status, c.ratio === undefined ? '' : Math.round(c.ratio * 100) / 100, c.detail]));
  sheet('Props', ['x (m)', 'y (m)', 'Load (kN)', 'Capacity (kN)', 'Note'], [10, 10, 12, 14, 24], d.props.map((n) => [Math.round(n.x * 1000) / 1000, Math.round(n.y * 1000) / 1000, Math.round(n.load * 10) / 10, Math.round(d.capacity * 10) / 10, n.extra ? 'extra (opening or step)' : '']));
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
