// Plain helpers for the DataGrid (components/ui/DataGrid.tsx): sorting and
// CSV export, kept apart so they can be tested on their own.

export type GridValue = string | number | null | undefined;

/** Compares two plain values: numbers as numbers, everything else as text in
 * natural order ("DR-2" before "DR-10"), empty values always last. */
export function compareValues(a: GridValue, b: GridValue): number {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** One CSV cell: quoted when it holds a comma, quote or line break, and
 * led by an apostrophe when it starts like a spreadsheet formula, so an
 * exported register can't run a formula when it is opened in Excel. */
export function csvCell(value: GridValue): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: GridValue[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
