import { afterEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import type { ReportKpis } from './api/reports.api';
import { buildReportsWorkbookBuffer, downloadReportsXls } from './reports-xls';

const kpis = (over: { issues?: Partial<ReportKpis['issues']>; snagging?: Partial<ReportKpis['snagging']> } = {}) => ({
  issues: {
    byStatus: { open: 2, closed: 0, mystery: 1 }, byPriority: { high: 2 }, byDiscipline: { STR: 1, XYZ: 1 },
    openList: [
      { id: 'i-1', issueNumber: 'ISS-001', title: 'Cracked slab', status: 'open', priority: 'high', discipline: 'STR', deadline: '2026-03-05T10:00:00Z', assignedToName: 'A. Builder' },
      { id: 'i-2', title: 'Loose rail', status: 'in_progress', priority: 'low' },
    ],
    ...over.issues,
  },
  snagging: {
    byStatus: {}, byPriority: {}, byTrade: {},
    openList: [],
    ...over.snagging,
  },
  rfis: {}, qaqc: {},
}) as unknown as ReportKpis;

async function readBack(data: ReportKpis) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildReportsWorkbookBuffer(data)) as ArrayBuffer);
  const rows = (name: string) => {
    const out: unknown[][] = [];
    wb.getWorksheet(name)!.eachRow((row) => out.push((row.values as unknown[]).slice(1)));
    return out;
  };
  return { wb, rows };
}

describe('buildReportsWorkbookBuffer', () => {
  it('writes an Issues and a Snagging sheet, credited to M4OS', async () => {
    const { wb } = await readBack(kpis());
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Issues', 'Snagging']);
    expect(wb.creator).toBe('M4OS');
  });

  it('labels issue breakdowns, skips zero counts and keeps unknown keys as-is', async () => {
    const { rows } = await readBack(kpis());
    const issues = rows('Issues');
    // Merged cells read back with the value repeated across the merge.
    expect(issues[0][0]).toBe('ISSUES REPORT');
    const flat = issues.map((r) => r.join('|'));
    expect(issues.map((r) => r[0])).toEqual(expect.arrayContaining(['BY STATUS', 'BY PRIORITY', 'BY DISCIPLINE', 'OPEN ISSUES']));
    expect(flat).toContain('Label|Count');
    expect(flat).toContain('Open|2');
    expect(flat).toContain('mystery|1');
    expect(flat).not.toContain('Closed|0');
    expect(flat).toContain('High|2');
    expect(flat).toContain('Structural|1');
    expect(flat).toContain('XYZ|1');
  });

  it('lists open issues with labels and fallbacks', async () => {
    const { rows } = await readBack(kpis());
    const issues = rows('Issues');
    const header = issues.findIndex((r) => r[0] === 'Number');
    expect(issues[header]).toEqual(['Number', 'Title', 'Status', 'Priority', 'Discipline', 'Deadline', 'Assigned To']);
    expect(issues[header + 1]).toEqual(['ISS-001', 'Cracked slab', 'Open', 'High', 'Structural', '05 Mar 2026', 'A. Builder']);
    expect(issues[header + 2]).toEqual(['i-2', 'Loose rail', 'In progress', 'Low', '—', '—', 'Unassigned']);
  });

  it('writes No data and an empty-list message when there is nothing to report', async () => {
    const { rows } = await readBack(kpis({ issues: { byStatus: {}, byPriority: {}, byDiscipline: {}, openList: [] } }));
    const flat = rows('Issues').map((r) => r.join('|'));
    expect(flat.filter((r) => r === 'No data|')).toHaveLength(3);
    expect(rows('Issues').map((r) => r[0])).toContain('No open issues.');
    expect(rows('Snagging').map((r) => r[0])).toContain('No open snag items.');
  });

  it('labels snag breakdowns and lists open snags', async () => {
    const { rows } = await readBack(kpis({
      snagging: {
        byStatus: { open: 3, fixed: 1 }, byPriority: { critical: 1 }, byTrade: { Tiling: 2 },
        openList: [
          { id: 's-1', snagNumber: 'SNG-1', title: 'Chipped tile', status: 'open', priority: 'critical', trade: 'Tiling', location: 'Lobby', dueDate: '2026-04-01T00:00:00Z', assignedToName: 'T. Fixer' },
          { id: 's-2', title: 'Scuffed wall', status: 'fixed', priority: 'medium' },
        ],
      } as never,
    }));
    const snag = rows('Snagging');
    const flat = snag.map((r) => r.join('|'));
    expect(snag[0][0]).toBe('SNAGGING REPORT');
    expect(flat).toEqual(expect.arrayContaining(['Open|3', 'Fixed|1', 'Critical|1', 'Tiling|2']));
    expect(snag.map((r) => r[0])).toEqual(expect.arrayContaining(['BY TRADE', 'OPEN SNAG ITEMS']));
    const header = snag.findIndex((r) => r[0] === 'Number');
    expect(snag[header]).toEqual(['Number', 'Title', 'Status', 'Priority', 'Trade', 'Location', 'Due Date', 'Assigned To']);
    expect(snag[header + 1]).toEqual(['SNG-1', 'Chipped tile', 'Open', 'Critical', 'Tiling', 'Lobby', '01 Apr 2026', 'T. Fixer']);
    expect(snag[header + 2]).toEqual(['s-2', 'Scuffed wall', 'Fixed', 'Medium', '—', '—', '—', 'Unassigned']);
  });
});

describe('downloadReportsXls', () => {
  afterEach(() => vi.restoreAllMocks());

  it('saves the workbook as <name>-report.xlsx through a temporary link', async () => {
    const createUrl = vi.fn(() => 'blob:report');
    const revokeUrl = vi.fn();
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('tower-a-report.xlsx');
      expect(this.href).toBe('blob:report');
    });

    await downloadReportsXls(kpis(), 'tower-a');

    expect(click).toHaveBeenCalledTimes(1);
    const blob = (createUrl.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(blob.size).toBeGreaterThan(0);
    expect(revokeUrl).toHaveBeenCalledWith('blob:report');
  });
});
