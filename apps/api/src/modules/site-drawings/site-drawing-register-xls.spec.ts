import ExcelJS from 'exceljs';
import { buildSiteDrawingRegisterWorkbookBuffer, type SiteDrawingRegisterRow } from './site-drawing-register-xls';
import { SECTION_FILL_ARGB, BLUEPRINT_ARGB } from '../../common/pdf/brand';

const row = (over: Partial<SiteDrawingRegisterRow> = {}): SiteDrawingRegisterRow => ({
  drawingNumber: 'A-101', drawingTitle: 'Ground floor plan', workflowStatus: 'approved', documentClassification: 'ifc', isSuperseded: false, sourceProvider: 'acc', ...over,
});
const load = async (rows: SiteDrawingRegisterRow[], label = 'Tower') => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildSiteDrawingRegisterWorkbookBuffer(rows, label));
  return wb.getWorksheet('Drawing Register')!;
};
const values = (sheet: ExcelJS.Worksheet, r: number) => (sheet.getRow(r).values as unknown[]).slice(1);

describe('site drawing register XLS', () => {
  it('titles the sheet with the project and counts drawings (singular/plural)', async () => {
    const one = await load([row()]);
    expect(one.getCell('A1').value).toBe('Tower — Drawing Register');
    expect(one.getCell('A2').value).toMatch(/^Generated \d{4}-\d{2}-\d{2} — 1 drawing$/);
    const none = await load([], 'P2');
    expect(none.getCell('A2').value).toMatch(/— 0 drawings$/);
    expect(none.rowCount).toBe(4);
  });

  it('writes a styled, frozen header row with all 16 columns', async () => {
    const sheet = await load([row()]);
    const header = values(sheet, 4);
    expect(header).toHaveLength(16);
    expect(header[0]).toBe('Drawing No.');
    expect(header).toContain('Responsible Subcontractor');
    expect(header[15]).toBe('Import Batch');
    const cell = sheet.getCell('A4');
    expect((cell.fill as ExcelJS.FillPattern).fgColor?.argb).toBe(SECTION_FILL_ARGB);
    expect(cell.font.color?.argb).toBe(BLUEPRINT_ARGB);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 4 });
  });

  it('writes one row per drawing, Yes/No for superseded and a dash for missing values', async () => {
    const sheet = await load([
      row({ discipline: 'ARC', revisionNumber: 'C', issueDate: '2026-12-01', importBatchId: 'b1' }),
      row({ drawingNumber: 'M-200', drawingTitle: 'Chiller', isSuperseded: true }),
    ]);
    const r1 = values(sheet, 5);
    expect(r1).toEqual(['A-101', 'Ground floor plan', 'ARC', '—', '—', '—', '—', 'C', 'approved', 'ifc', 'No', 'acc', '2026-12-01', '—', '—', 'b1']);
    const r2 = values(sheet, 6);
    expect(r2[0]).toBe('M-200');
    expect(r2[10]).toBe('Yes');
    expect(sheet.rowCount).toBe(6);
  });
});
