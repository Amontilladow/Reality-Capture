export interface Table {
  name: string;
  headers: string[];
  widths: number[];
  rows: (string | number)[][];
}

/** One sheet per table, each marked as not for construction. */
export async function workbook(title: string, tables: Table[]): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const font = { name: 'Calibri', size: 11 };
  for (const t of tables) {
    const ws = wb.addWorksheet(t.name);
    ws.addRow([`${title} - NOT FOR CONSTRUCTION until checked and approved by an engineer`]).font = { ...font, bold: true };
    ws.addRow([]);
    ws.addRow(t.headers).font = { ...font, bold: true };
    t.rows.forEach((r) => (ws.addRow(r).font = font));
    t.widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    ws.views = [{ state: 'frozen', ySplit: 3 }];
  }
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
