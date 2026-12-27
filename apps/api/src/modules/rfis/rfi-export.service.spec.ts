import ExcelJS from 'exceljs';
import { RfiExportService } from './rfi-export.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { RfisService } from './rfis.service';
import type { RfiNoticeLettersService } from './rfi-notice-letters.service';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function setup(download: (key: string) => Promise<Buffer>) {
  const rfi = {
    id: 'r1', projectId: 'p1', rfiNumber: 'RFI-007', subject: 'Slab edge', question: '<p>Confirm</p>',
    status: 'submitted', priority: 'high', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
    queryStamp: 'QS-1', createdByName: 'Ann Engineer',
  };
  // getPdfData's reads, in order: project, organizations, attachments, comments, audit.
  const results: unknown[][] = [
    [{ name: 'Tower A', code: 'TA', logoStorageKey: 'logo-key', stampStorageKey: null }],
    [{ slot: 'client', name: 'Client Co', orgRef: 'C-1', logoStorageKey: null }],
    [
      { id: 'a1', filename: 'site.png', kind: 'query', storageKey: 'att-key' },
      { id: 'a2', filename: 'spec.pdf', kind: 'response', storageKey: 'pdf-key' },
    ],
    [{ body: 'Please confirm', organizationSlot: 'client', createdAt: '2026-01-03T00:00:00Z', userName: 'Bo' }],
    [{ action: 'rfi.submitted', userName: 'Ann Engineer', occurredAt: '2026-01-02T00:00:00Z' }],
  ];
  const db = { withTenant: jest.fn(async () => results.shift()) } as unknown as DatabaseService;
  const storage = { download: jest.fn(download) } as unknown as StorageService;
  const rfis = { findOne: jest.fn(async () => rfi) } as unknown as RfisService;
  return new RfiExportService(db, storage, rfis, {} as unknown as RfiNoticeLettersService);
}

async function sheetText(buffer: Buffer): Promise<{ text: string; images: number }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const parts: string[] = [];
  const sheet = wb.worksheets[0];
  sheet.eachRow((row) => row.eachCell((c) => { if (c.value != null) parts.push(String(c.value)); }));
  return { text: parts.join('\n'), images: sheet.getImages().length };
}

describe('RfiExportService.generateXls', () => {
  it('builds the workbook server-side from the RFI, its comments, audit trail and images', async () => {
    const svc = setup(async () => PNG);
    const { buffer, filename, warnings } = await svc.generateXls('c1', 'p1', 'r1');
    expect(filename).toBe('RFI-007.xlsx');
    expect(warnings).toEqual([]);
    const { text, images } = await sheetText(buffer);
    expect(text).toContain('Tower A · TA');
    expect(text).toContain('Submitted');
    expect(text).toContain('QS-1');
    expect(text).toContain('Please confirm');
    expect(text).toContain('rfi.submitted');
    expect(text).toContain('site.png');
    expect(text).toContain('spec.pdf');
    expect(images).toBe(2); // project logo + the image attachment thumbnail
  });

  it('still exports, with warnings, when images cannot be downloaded', async () => {
    const svc = setup(async () => { throw new Error('S3 down'); });
    const { buffer, warnings } = await svc.generateXls('c1', 'p1', 'r1');
    expect(warnings).toEqual(expect.arrayContaining([expect.stringContaining('project logo'), expect.stringContaining('site.png')]));
    expect((await sheetText(buffer)).images).toBe(0);
  });
});
