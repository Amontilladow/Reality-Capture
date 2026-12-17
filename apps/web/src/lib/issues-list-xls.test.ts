import { describe, it, expect, vi } from 'vitest';
import ExcelJS from 'exceljs';

vi.mock('./api/client', () => ({ apiGet: vi.fn(), http: {} }));

import type { IssueListItem } from './api/issues.api';
import { buildIssuesListWorkbookBuffer } from './issues-list-xls';
import { STATUS_LABELS, PRIORITY_LABELS } from './constants/issue-constants';

const issue = (over: Partial<IssueListItem>) => ({
  id: 'i-1', issueNumber: 'ISS-001', title: 'Cracked slab', status: 'open', priority: 'high',
  issueType: 'defect', createdAt: '2026-01-02T09:30:00Z',
  ...over,
}) as unknown as IssueListItem;

async function readBack(issues: IssueListItem[]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildIssuesListWorkbookBuffer(issues)) as ArrayBuffer);
  const sheet = wb.getWorksheet('Issues')!;
  const rows: unknown[][] = [];
  sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return rows;
}

describe('buildIssuesListWorkbookBuffer', () => {
  it('writes a header row and one row per issue with display labels', async () => {
    const rows = await readBack([
      issue({}),
      issue({ id: 'i-2', issueNumber: undefined, title: 'Missing handrail', status: 'closed', priority: 'low', assignedToName: 'A. Builder', buildingName: 'Block B', closedAt: '2026-01-05T10:00:00Z' }),
    ]);

    expect(rows[0]).toEqual(['Issue #', 'Title', 'Status', 'Priority', 'Type', 'Category', 'Discipline', 'Assignee', 'Location', 'Deadline', 'Created', 'Closed']);
    expect(rows).toHaveLength(3);
    expect(rows[1].slice(0, 5)).toEqual(['ISS-001', 'Cracked slab', STATUS_LABELS.open, PRIORITY_LABELS.high, 'Defect']);
    // Falls back to the id when there is no issue number, and to the building when there is no location.
    expect(rows[2][0]).toBe('i-2');
    expect(rows[2][7]).toBe('A. Builder');
    expect(rows[2][8]).toBe('Block B');
    expect(rows[2][11]).toBeTruthy();
  });

  it('exports an empty list as just the header', async () => {
    expect(await readBack([])).toHaveLength(1);
  });
});
