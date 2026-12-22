import ExcelJS from 'exceljs';
import { addIssueSheet, buildIssueWorkbookBuffer, type IssueXlsData } from './issue-xls';

const base: IssueXlsData = { issueNumber: 'ISS-5', title: 'Cracked tile', status: 'open', priority: 'low', issueTypeLabel: 'Defect', createdAt: '01/12/2026', projectName: 'Villa 4' };

// Smallest valid PNG (1x1 transparent pixel).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const sheetFor = (d: Partial<IssueXlsData> = {}) => {
  const wb = new ExcelJS.Workbook();
  addIssueSheet(wb, 'Sheet A', { ...base, ...d });
  return { wb, sheet: wb.getWorksheet('Sheet A')! };
};
const col = (sheet: ExcelJS.Worksheet, c: number) => {
  const out: string[] = [];
  sheet.eachRow((row) => { const v = row.getCell(c).value; if (v != null && v !== '') out.push(String(v)); });
  return out;
};
const pairs = (sheet: ExcelJS.Worksheet) => {
  const out: Record<string, string> = {};
  sheet.eachRow((row) => { const k = row.getCell(1).value; const v = row.getCell(2).value; if (typeof k === 'string' && typeof v === 'string' && k) out[k] = v; });
  return out;
};

describe('issue XLS', () => {
  it('writes the project title, issue heading and section headings in order', () => {
    const { sheet } = sheetFor({ projectCode: 'V4' });
    const first = col(sheet, 1);
    expect(first[0]).toBe('Villa 4 · V4');
    expect(first[1]).toBe('ISSUE ISS-5');
    const sections = first.filter((v) => /^[A-Z ]+$/.test(v) && v.length > 4);
    expect(sections).toEqual(['ISSUE DETAILS', 'TITLE', 'DESCRIPTION', 'ATTACHMENTS', 'COMMENTS', 'ACTIVITY LOG']);
    expect(sheet.columns.map((c) => c.width)).toEqual([26, 74, 14]);
  });

  it('fills detail rows with fallbacks for missing values and no Closed row while open', () => {
    const { sheet } = sheetFor();
    expect(pairs(sheet)).toMatchObject({
      Status: 'open', Priority: 'low', Type: 'Defect', Discipline: '—', Category: '—', 'Assigned To': 'Unassigned', Location: '—', 'Due Date': '—', Created: '— · 01/12/2026',
    });
    expect(pairs(sheet)).not.toHaveProperty('Closed');
    const all = col(sheet, 1);
    expect(all).toEqual(expect.arrayContaining(['Cracked tile', '—', 'No attachments.', 'No comments.', 'No activity recorded.']));
    expect(all).not.toContain('PHOTOS FROM PIN');
  });

  it('writes provided details, comments and activity events', () => {
    const { sheet } = sheetFor({
      disciplineLabel: 'ARC', categoryLabel: 'Finishes', assignedToName: 'Sam', locationName: 'Lobby', deadline: '10/12/2026', createdByName: 'Ali', closedAt: '09/12/2026 10:00',
      description: 'Hairline crack',
      comments: [{ userName: 'Sam', body: 'Replace it', createdAt: 'c1' }, { body: 'ok', createdAt: 'c2' }],
      activityEvents: [{ action: 'closed the issue', occurredAt: 't1' }, { action: 'commented', userName: 'Ali', occurredAt: 't2' }],
    });
    expect(pairs(sheet)).toMatchObject({ Discipline: 'ARC', Category: 'Finishes', 'Assigned To': 'Sam', Location: 'Lobby', 'Due Date': '10/12/2026', Created: 'Ali · 01/12/2026', Closed: '09/12/2026 10:00', t1: 'System — closed the issue', t2: 'Ali — commented' });
    expect(col(sheet, 1)).toEqual(expect.arrayContaining(['Hairline crack', 'Sam · c1\nReplace it', 'Someone · c2\nok']));
  });

  it('lists attachments and pin photos, embedding only those with an image and extension', () => {
    const { wb, sheet } = sheetFor({
      attachments: [{ filename: 'a.png', imageBuffer: PNG, imageExtension: 'png' }, { filename: 'b.pdf' }, { filename: 'c.png', imageBuffer: PNG }],
      pinPhotos: [{ filename: 'Pin (Photo)', imageBuffer: PNG, imageExtension: 'jpeg' }],
    });
    expect(col(sheet, 2)).toEqual(expect.arrayContaining(['a.png', 'b.pdf', 'c.png', 'Pin (Photo)']));
    expect(col(sheet, 1)).toContain('PHOTOS FROM PIN');
    expect(sheet.getImages()).toHaveLength(2);
    expect((wb as unknown as { model: { media: unknown[] } }).model.media).toHaveLength(2);
  });

  it('buildIssueWorkbookBuffer produces a readable workbook with a single "Issue" sheet', async () => {
    const buf = await buildIssueWorkbookBuffer({ ...base, attachments: [{ filename: 'a.png', imageBuffer: PNG, imageExtension: 'png' }] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Issue']);
    expect(wb.getWorksheet('Issue')!.getCell('A2').value).toBe('ISSUE ISS-5');
  });
});
