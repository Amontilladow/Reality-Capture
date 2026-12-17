import { describe, it, expect, vi } from 'vitest';
import ExcelJS from 'exceljs';
import type { Rfi, RfiWorkflowStatus } from '@engineeringos/types';

// No export assets: the workbook is built from the RFI alone.
vi.mock('./api/client', () => ({ apiGet: vi.fn().mockRejectedValue(new Error('offline')) }));

import { buildRfiWorkbookBuffer } from './rfi-xls';

const rfi = (status: RfiWorkflowStatus) => ({
  id: 'rfi-1', companyId: 'co-1', projectId: 'p-1', rfiNumber: 'RFI-001',
  subject: 'Slab edge', question: 'Confirm edge detail', status, priority: 'high',
  costImpact: false, timeImpact: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
}) as unknown as Rfi;

async function statusCell(status: RfiWorkflowStatus): Promise<unknown> {
  const { buffer } = await buildRfiWorkbookBuffer(rfi(status));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as ArrayBuffer);
  let value: unknown;
  wb.worksheets[0].eachRow((row) => { if (row.getCell(1).value === 'Status') value = row.getCell(2).value; });
  return value;
}

describe('buildRfiWorkbookBuffer status', () => {
  // Workflow statuses the backend writes besides the legacy four used to
  // export as a blank Status cell.
  it.each([
    ['submitted', 'Submitted'],
    ['under_review', 'Under review'],
    ['awaiting_clarification', 'Awaiting clarification'],
    ['responded', 'Responded'],
    ['open', 'Open'],
    ['closed', 'Closed'],
  ] as const)('labels %s as %s', async (status, label) => {
    expect(await statusCell(status)).toBe(label);
  });

  it('falls back to the raw value for an unknown status instead of a blank cell', async () => {
    expect(await statusCell('archived' as RfiWorkflowStatus)).toBe('archived');
  });
});
