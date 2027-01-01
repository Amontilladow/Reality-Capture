import type { Design } from './design';
import { quantities } from './quantities';
import type { Check, Project } from './types';
import { workbook, type Table } from './workbook';

export const checksTable = (checks: Check[]): Table => ({
  name: 'Checks', headers: ['Group', 'Check', 'Result', 'Ratio', 'Detail'], widths: [14, 48, 14, 8, 90],
  rows: checks.map((c) => [c.group, c.name, c.status, c.ratio === undefined ? '' : Math.round(c.ratio * 100) / 100, c.detail]),
});

/** Bill of quantities, cutting list, checks and prop loads as one workbook. */
export function writeXlsx(p: Project, d: Design, extra: Table[] = []): Promise<ArrayBuffer> {
  const { boq, cutting } = quantities(p, d);
  return workbook(p.name, [
    ...extra,
    { name: 'BOQ', headers: ['Item', 'Size', 'Quantity', 'Unit'], widths: [48, 44, 12, 10], rows: boq.map((l) => [l.item, l.size, l.quantity, l.unit]) },
    { name: 'Cutting list', headers: ['Member', 'Stock (m)', 'Cuts (m)', 'Pieces of stock'], widths: [32, 12, 50, 16], rows: cutting.map((c) => [c.member, c.stock, c.cuts.map((v) => v.toFixed(2)).join(' + '), c.count]) },
    checksTable(d.checks),
    { name: 'Props', headers: ['x (m)', 'y (m)', 'Load (kN)', 'Capacity (kN)', 'Note'], widths: [10, 10, 12, 14, 24], rows: d.props.map((n) => [Math.round(n.x * 1000) / 1000, Math.round(n.y * 1000) / 1000, Math.round(n.load * 10) / 10, Math.round(d.capacity * 10) / 10, n.extra ? 'extra (opening or step)' : '']) },
  ]);
}
