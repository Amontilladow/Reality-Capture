import ExcelJS from 'exceljs';
import type { Rfi, RfiWorkflowStatus } from '@engineeringos/types';
import { buildRfiWorkbookBuffer } from './rfi-xls';

const rfi = (status: RfiWorkflowStatus) => ({
  id: 'rfi-1', companyId: 'co-1', projectId: 'p-1', rfiNumber: 'RFI-001',
  subject: 'Slab edge', question: '<p>Confirm edge detail</p>', status, priority: 'high',
  costImpact: false, timeImpact: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
}) as unknown as Rfi;

async function cells(buffer: Buffer): Promise<Map<string, unknown>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const out = new Map<string, unknown>();
  wb.worksheets[0].eachRow((row) => { const k = row.getCell(1).value; if (typeof k === 'string' && k) out.set(k, row.getCell(2).value); });
  return out;
}

describe('buildRfiWorkbookBuffer', () => {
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
    const { buffer } = await buildRfiWorkbookBuffer(rfi(status));
    expect((await cells(buffer)).get('Status')).toBe(label);
  });

  it('falls back to the raw value for an unknown status instead of a blank cell', async () => {
    const { buffer } = await buildRfiWorkbookBuffer(rfi('archived' as RfiWorkflowStatus));
    expect((await cells(buffer)).get('Status')).toBe('archived');
  });

  it('warns when a configured logo, stamp or image attachment could not be embedded', async () => {
    const { warnings } = await buildRfiWorkbookBuffer(rfi('submitted'), { logoStorageKey: 'k1', stampStorageKey: 'k2' }, {
      organizations: [{ slot: 'client', name: 'Client Co', hasLogo: true }],
      queryAttachments: [{ id: 'a1', filename: 'site.jpg' }, { id: 'a2', filename: 'spec.pdf' }],
    });
    expect(warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('project logo'),
      expect.stringContaining('project stamp'),
      expect.stringContaining('site.jpg'),
    ]));
    expect(warnings.some((w) => w.includes('spec.pdf'))).toBe(false);
  });

  it('embeds images supplied as export assets without warnings', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const asset = { base64: png.toString('base64'), mimeType: 'image/png' };
    const { buffer, warnings } = await buildRfiWorkbookBuffer(rfi('submitted'), { logoStorageKey: 'k1' }, {
      assets: { logo: asset, organizations: [], attachments: [{ id: 'a1', ...asset }] },
      queryAttachments: [{ id: 'a1', filename: 'site.png' }],
    });
    expect(warnings).toEqual([]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    expect(wb.worksheets[0].getImages()).toHaveLength(2);
  });
});
