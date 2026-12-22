import JSZip from 'jszip';
import { IssueExportService } from './issue-export.service';
import { renderIssuePdf } from './issue-pdf.template';
import { buildIssueWorkbookBuffer } from './issue-xls';
import { downloadOptionalAsset } from '../storage/download-optional-asset';
import { mergeAttachmentPdfs } from '../../common/pdf/attachment-pdf-merge.util';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { IssuesService } from './issues.service';

jest.mock('./issue-pdf.template', () => ({ renderIssuePdf: jest.fn(async () => Buffer.from('summary')) }));
jest.mock('./issue-xls', () => ({ buildIssueWorkbookBuffer: jest.fn(async () => new Uint8Array([1, 2, 3]).buffer) }));
jest.mock('../storage/download-optional-asset', () => ({ downloadOptionalAsset: jest.fn(async (_s: unknown, key: string) => Buffer.from(`img:${key}`)) }));
jest.mock('../../common/pdf/attachment-pdf-merge.util', () => ({ mergeAttachmentPdfs: jest.fn(async (summary: Buffer) => Buffer.concat([summary, Buffer.from('+appendix')])) }));

const renderMock = renderIssuePdf as jest.Mock;
const xlsMock = buildIssueWorkbookBuffer as jest.Mock;
const downloadMock = downloadOptionalAsset as jest.Mock;
const mergeMock = mergeAttachmentPdfs as jest.Mock;

const issue = {
  id: 'id-1', issueNumber: 'ISS-1', title: 'Leak', status: 'open', priority: 'high', issueType: 'defect', discipline: 'MEP', category: 'design_issue',
  description: 'desc', createdByName: 'Ali', createdAt: '2026-12-01T08:00:00Z', assignedToName: 'Sam', deadline: '2026-12-31T00:00:00Z',
  locationName: undefined, buildingName: 'Block A', closedAt: null, locationId: 'loc-1',
};
const activities = [
  { activityType: 'comment', content: 'first comment', performedByName: 'Sam', createdAt: '2026-12-02T09:00:00Z' },
  { activityType: 'comment', attachmentUrl: 'k/photo.jpg', attachmentName: 'photo.jpg', createdAt: '2026-12-02T09:00:00Z' },
  { activityType: 'comment', attachmentUrl: 'k/spec.pdf', attachmentName: 'spec.pdf', createdAt: '2026-12-02T09:00:00Z' },
  { activityType: 'status_change', fromValue: 'open', toValue: 'in_progress', performedByName: 'Sam', createdAt: '2026-12-03T09:00:00Z' },
  { activityType: 'status_force', toValue: 'closed', createdAt: '2026-12-03T09:00:00Z' },
  { activityType: 'reminder', createdAt: '2026-12-03T09:00:00Z' },
  { activityType: 'something_new', createdAt: '2026-12-03T09:00:00Z' },
];
const pinCaptures = [
  { id: 'c1', title: 'Crack', captureType: 'photo_standard', originalKey: 'orig/1.heic', thumbKey: 'thumb/1.jpg' },
  { id: 'c2', title: '', captureType: 'video', originalKey: 'orig/2.mp4', thumbKey: null },
  { id: 'c3', title: 'Pano', captureType: 'photo_360', originalKey: 'orig/3.jpg', thumbKey: undefined },
];

describe('IssueExportService', () => {
  let db: { withTenant: jest.Mock };
  let issues: { findOne: jest.Mock };
  let svc: IssueExportService;

  const primeDb = (opts: { withPin?: boolean; project?: Record<string, unknown> | undefined } = {}) => {
    const project = 'project' in opts ? opts.project : { name: 'Tower', code: 'TW' };
    db.withTenant.mockResolvedValueOnce(activities).mockResolvedValueOnce(project ? [project] : []);
    if (opts.withPin !== false) db.withTenant.mockResolvedValueOnce(pinCaptures);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    db = { withTenant: jest.fn() };
    issues = { findOne: jest.fn(async () => ({ ...issue })) };
    svc = new IssueExportService(db as unknown as DatabaseService, {} as StorageService, issues as unknown as IssuesService);
  });

  it('generatePdf maps the issue, splits activities three ways and labels the activity log', async () => {
    primeDb();
    const { buffer, filename } = await svc.generatePdf('c1', 'p1', 'id-1');
    expect(filename).toBe('ISS-1.pdf');
    expect(buffer.toString()).toBe('summary+appendix');
    expect(issues.findOne).toHaveBeenCalledWith('c1', 'p1', 'id-1');
    const data = renderMock.mock.calls[0][0];
    expect(data).toMatchObject({
      issueNumber: 'ISS-1', issueTypeLabel: 'Defect', disciplineLabel: 'MEP', categoryLabel: 'Design issue',
      createdAt: '01/12/2026', deadline: '31/12/2026', locationName: 'Block A', closedAt: undefined, projectName: 'Tower', projectCode: 'TW',
    });
    expect(data.comments).toEqual([expect.objectContaining({ userName: 'Sam', body: 'first comment' })]);
    expect(data.statusEvents.map((e: { action: string }) => e.action)).toEqual([
      'changed status: open → in_progress', 'force-changed status: ? → closed', 'sent a reminder', 'commented',
    ]);
  });

  it('downloads thumbnails only for image attachments and pin photos with a static rendition', async () => {
    primeDb();
    await svc.generatePdf('c1', 'p1', 'id-1');
    const data = renderMock.mock.calls[0][0];
    expect(data.attachments).toEqual([
      { filename: 'photo.jpg', imageBuffer: Buffer.from('img:k/photo.jpg') },
      { filename: 'spec.pdf', imageBuffer: undefined },
    ]);
    expect(data.pinPhotos).toEqual([
      { filename: 'Crack (Photo)', imageBuffer: Buffer.from('img:thumb/1.jpg') },
      { filename: 'Untitled (Video)', imageBuffer: undefined },
      { filename: 'Pano (360° Photo)', imageBuffer: Buffer.from('img:orig/3.jpg') },
    ]);
    expect(downloadMock.mock.calls.map((c) => c[1])).toEqual(['k/photo.jpg', 'thumb/1.jpg', 'orig/3.jpg']);
  });

  it('passes every attachment and pin photo to the PDF appendix with the extension taken from the storage key', async () => {
    primeDb();
    await svc.generatePdf('c1', 'p1', 'id-1');
    expect(mergeMock.mock.calls[0][1]).toEqual([
      { filename: 'photo.jpg', storageKey: 'k/photo.jpg', extension: 'jpg' },
      { filename: 'spec.pdf', storageKey: 'k/spec.pdf', extension: 'pdf' },
      { filename: 'Crack (Photo)', storageKey: 'thumb/1.jpg', extension: 'jpg' },
      { filename: 'Untitled (Video)', storageKey: undefined, extension: '' },
      { filename: 'Pano (360° Photo)', storageKey: 'orig/3.jpg', extension: 'jpg' },
    ]);
  });

  it('skips the pin query without a location and falls back when the project and labels are missing', async () => {
    issues.findOne.mockResolvedValueOnce({ ...issue, locationId: null, issueNumber: undefined, issueType: 'mystery', discipline: null, category: null, locationName: 'Kitchen', closedAt: '2026-12-05T10:00:00Z' });
    primeDb({ withPin: false, project: undefined });
    const { filename } = await svc.generatePdf('c1', 'p1', 'id-1');
    expect(db.withTenant).toHaveBeenCalledTimes(2);
    expect(filename).toBe('id-1.pdf');
    const data = renderMock.mock.calls[0][0];
    expect(data).toMatchObject({ issueNumber: 'id-1', issueTypeLabel: 'mystery', disciplineLabel: undefined, categoryLabel: undefined, locationName: 'Kitchen', projectName: '—', pinPhotos: [] });
    expect(data.closedAt).toContain('05/12/2026');
  });

  it('generateXls builds the workbook with JPEG thumbnails and named activity events', async () => {
    primeDb();
    const { buffer, filename } = await svc.generateXls('c1', 'p1', 'id-1');
    expect(filename).toBe('ISS-1.xlsx');
    expect([...buffer]).toEqual([1, 2, 3]);
    const data = xlsMock.mock.calls[0][0];
    expect(data.attachments).toEqual([{ filename: 'photo.jpg', imageBuffer: Buffer.from('img:k/photo.jpg'), imageExtension: 'jpeg' }, { filename: 'spec.pdf' }]);
    expect(data.pinPhotos[1]).toEqual({ filename: 'Untitled (Video)' });
    expect(data.pinPhotos[0].imageExtension).toBe('jpeg');
    expect(data.activityEvents).toHaveLength(4);
  });

  it('bulk PDF export zips one file per issue and de-duplicates repeated names', async () => {
    for (let i = 0; i < 3; i++) primeDb();
    const { buffer, filename } = await svc.generateBulkPdf('c1', 'p1', ['a', 'b', 'c']);
    expect(filename).toMatch(/^issues-export-\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = await JSZip.loadAsync(buffer);
    expect(Object.keys(zip.files).sort()).toEqual(['ISS-1 (2).pdf', 'ISS-1 (3).pdf', 'ISS-1.pdf']);
    expect(await zip.file('ISS-1.pdf')!.async('string')).toBe('summary+appendix');
  });

  it('bulk XLS export zips one workbook per issue', async () => {
    primeDb(); primeDb();
    const { buffer } = await svc.generateBulkXls('c1', 'p1', ['a', 'b']);
    const zip = await JSZip.loadAsync(buffer);
    expect(Object.keys(zip.files).sort()).toEqual(['ISS-1 (2).xlsx', 'ISS-1.xlsx']);
    expect(xlsMock).toHaveBeenCalledTimes(2);
  });
});
