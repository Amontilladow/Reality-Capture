import type ExcelJS from 'exceljs';
import type { IssueListItem } from './api/issues.api';
import {
  STATUS_LABELS, PRIORITY_LABELS, ISSUE_TYPE_LABELS, ISSUE_CATEGORY_LABELS, ISSUE_DISCIPLINE_LABELS,
  formatDeadline, formatDateTime,
} from './constants/issue-constants';

// Issues-list "Export" (one row per issue). exceljs is imported on demand so
// users who never export don't pay for it in the main bundle; it is the same
// library the RFI and Reports exports use.
const COLUMNS: Array<{ header: string; width: number; value: (i: IssueListItem) => string | number }> = [
  { header: 'Issue #', width: 10, value: (i) => i.issueNumber ?? i.id },
  { header: 'Title', width: 40, value: (i) => i.title },
  { header: 'Status', width: 14, value: (i) => STATUS_LABELS[i.status] },
  { header: 'Priority', width: 12, value: (i) => PRIORITY_LABELS[i.priority] },
  { header: 'Type', width: 16, value: (i) => ISSUE_TYPE_LABELS[i.issueType] },
  { header: 'Category', width: 18, value: (i) => (i.category ? ISSUE_CATEGORY_LABELS[i.category] : '') },
  { header: 'Discipline', width: 18, value: (i) => (i.discipline ? ISSUE_DISCIPLINE_LABELS[i.discipline] : '') },
  { header: 'Assignee', width: 22, value: (i) => i.assignedToName ?? '' },
  { header: 'Location', width: 24, value: (i) => i.locationName ?? i.buildingName ?? '' },
  { header: 'Deadline', width: 16, value: (i) => (i.deadline ? formatDeadline(i.deadline) : '') },
  { header: 'Created', width: 20, value: (i) => formatDateTime(i.createdAt) },
  { header: 'Closed', width: 20, value: (i) => (i.closedAt ? formatDateTime(i.closedAt) : '') },
];

export async function buildIssuesListWorkbookBuffer(issues: IssueListItem[]): Promise<ExcelJS.Buffer> {
  const { default: Excel } = await import('exceljs');
  const workbook = new Excel.Workbook();
  workbook.creator = 'M4OS';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Issues');
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, width: c.width }));
  sheet.getRow(1).font = { bold: true };
  for (const issue of issues) sheet.addRow(COLUMNS.map((c) => c.value(issue)));

  return workbook.xlsx.writeBuffer();
}

export async function downloadIssuesListXls(issues: IssueListItem[]): Promise<void> {
  const buffer = await buildIssuesListWorkbookBuffer(issues);
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `issues-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
