import type { Response } from 'express';
import { BadRequestException, StreamableFile } from '@nestjs/common';
import type { AuthenticatedUser } from '@engineeringos/types';
import { IssuesController, ElementIssuesController, IssueLookupController } from './issues.controller';
import type { IssuesService } from './issues.service';
import type { IssueExportService } from './issue-export.service';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});
const fakeRes = () => { const set = jest.fn(); return { res: { set } as unknown as Response, set }; };

describe('IssuesController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'engineering_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let exp: Record<string, jest.Mock>;
  let ctrl: IssuesController;
  beforeEach(() => {
    svc = stub();
    exp = stub();
    // One stub stands in for IssuesService, IssueRemindersService and IssueDashboardService, so every case below
    // still asserts on svc.
    ctrl = new IssuesController(svc as unknown as IssuesService, exp as unknown as IssueExportService, svc as never, svc as never);
  });

  const dto = { x: 1 } as never;
  const cases: Array<[keyof IssuesController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getScreenshotUploadUrl', [u, 'p1'], 'getScreenshotUploadUrl', ['c1', 'p1']],
    ['getSummary', [u, 'p1'], 'getSummary', ['c1', 'p1', 'u1']],
    ['getDashboard', [u, 'p1'], 'getDashboard', ['c1', 'p1']],
    ['bulkClose', [u, 'p1', dto], 'bulkClose', ['c1', 'p1', 'u1', 'engineering_manager', dto]],
    ['broadcastReminder', [u, 'p1', dto], 'broadcastReminder', ['c1', 'p1', 'u1', dto]],
    ['userReminder', [u, 'p1', dto], 'userReminder', ['c1', 'p1', 'u1', dto]],
    ['warnUser', [u, 'p1', dto], 'warnUser', ['c1', 'p1', 'u1', dto]],
    ['update', [u, 'p1', 'i1', dto], 'update', ['c1', 'p1', 'i1', 'u1', dto]],
    ['close', [u, 'p1', 'i1'], 'close', ['c1', 'p1', 'i1', 'u1', 'engineering_manager']],
    ['delete', [u, 'p1', 'i1'], 'delete', ['c1', 'p1', 'i1', 'u1', 'engineering_manager']],
    ['bulkDelete', [u, 'p1', { ids: ['a'] }], 'bulkDelete', ['c1', 'p1', ['a'], 'u1', 'engineering_manager']],
    ['getActivities', [u, 'p1', 'i1'], 'getActivities', ['c1', 'p1', 'i1']],
    ['addCapture', [u, 'p1', 'i1', { captureId: 'cap', isPrimary: true, caption: 'cc' }], 'addCapture', ['c1', 'p1', 'i1', 'u1', 'cap', true, 'cc']],
    ['getEvidence', [u, 'p1', 'i1'], 'getEvidence', ['c1', 'p1', 'i1']],
    ['forward', [u, 'p1', 'i1', dto], 'forward', ['c1', 'p1', 'i1', 'u1', 'engineering_manager', dto]],
    ['submitCorrectiveAction', [u, 'p1', 'i1', dto], 'submitCorrectiveAction', ['c1', 'p1', 'i1', 'u1', 'engineering_manager', dto]],
    ['verify', [u, 'p1', 'i1', dto], 'verify', ['c1', 'p1', 'i1', 'u1', dto]],
    ['scheduleReminder', [u, 'p1', 'i1', dto], 'scheduleReminder', ['c1', 'p1', 'i1', 'u1', dto]],
    ['listPendingReminders', [u, 'p1', 'i1'], 'listPendingReminders', ['c1', 'p1', 'i1']],
    ['cancelScheduledReminder', [u, 'p1', 'i1', 'r9'], 'cancelScheduledReminder', ['c1', 'p1', 'i1', 'r9']],
    ['forceStatus', [u, 'p1', 'i1', dto], 'forceStatus', ['c1', 'p1', 'i1', 'u1', dto]],
    ['getAttachmentUploadUrl', [u, 'p1', dto], 'getAttachmentUploadUrl', ['c1', 'p1', dto]],
    ['addAttachment', [u, 'p1', 'i1', dto], 'addAttachment', ['c1', 'p1', 'i1', 'u1', dto]],
  ];

  it.each(cases)('%s calls the service with the right arguments and wraps it in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the caller as the viewer and returns a paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [1], page: 1, perPage: 20, total: 1, totalPages: 1 });
    const res = await ctrl.findAll(u, 'p1', { page: 1, status: 'open' } as never);
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', { page: 1, status: 'open' }, 'u1');
    expect(res).toEqual({ data: [1], meta: { page: 1, perPage: 20, total: 1, totalPages: 1 }, error: null });
  });

  it('listReminders returns the paginated envelope', async () => {
    svc.listReminders.mockResolvedValueOnce({ data: [], page: 3, perPage: 5, total: 10, totalPages: 2 });
    expect((await ctrl.listReminders(u, 'p1', { page: 3 } as never)).meta).toEqual({ page: 3, perPage: 5, total: 10, totalPages: 2 });
  });

  it('findOne marks the issue opened, ignores a failure doing so, and attaches viewer actions', async () => {
    svc.markOpenedByAssignee.mockRejectedValueOnce(new Error('db down'));
    svc.findOne.mockResolvedValueOnce({ id: 'i1', title: 'Leak' });
    svc.getViewerActions.mockResolvedValueOnce({ canClose: true });
    const res = await ctrl.findOne(u, 'p1', 'i1');
    expect(svc.markOpenedByAssignee).toHaveBeenCalledWith('c1', 'p1', 'i1', 'u1');
    expect(svc.getViewerActions).toHaveBeenCalledWith('c1', 'p1', { id: 'i1', title: 'Leak' }, 'u1', 'engineering_manager');
    expect(res).toEqual({ data: { id: 'i1', title: 'Leak', viewerActions: { canClose: true } }, error: null });
  });

  it('addActivity accepts comments and captures but rejects workflow entries without calling the service', async () => {
    await expect(ctrl.addActivity(u, 'p1', 'i1', { activityType: 'status_changed' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.addActivity).not.toHaveBeenCalled();
    await ctrl.addActivity(u, 'p1', 'i1', { activityType: 'comment' } as never);
    await ctrl.addActivity(u, 'p1', 'i1', { activityType: 'capture_added' } as never);
    expect(svc.addActivity).toHaveBeenCalledTimes(2);
    try { await ctrl.addActivity(u, 'p1', 'i1', { activityType: 'x' } as never); } catch (e) {
      expect((e as BadRequestException).getResponse()).toMatchObject({ code: 'ACTIVITY_TYPE_NOT_ALLOWED' });
    }
  });

  it.each([
    ['bulkExportPdf', 'generateBulkPdf', 'application/zip'],
    ['bulkExportXls', 'generateBulkXls', 'application/zip'],
  ] as const)('%s zips the selected issues', async (method, gen, type) => {
    exp[gen].mockResolvedValueOnce({ buffer: Buffer.from('z'), filename: 'issues.zip' });
    const { res, set } = fakeRes();
    const out = await ctrl[method](u, 'p1', { issueIds: ['a', 'b'] } as never, res);
    expect(exp[gen]).toHaveBeenCalledWith('c1', 'p1', ['a', 'b']);
    expect(set).toHaveBeenCalledWith({ 'Content-Type': type, 'Content-Disposition': 'attachment; filename="issues.zip"' });
    expect(out).toBeInstanceOf(StreamableFile);
  });

  it('downloadPdf and downloadXls set their content types', async () => {
    exp.generatePdf.mockResolvedValueOnce({ buffer: Buffer.from('p'), filename: 'ISS-1.pdf' });
    exp.generateXls.mockResolvedValueOnce({ buffer: Buffer.from('x'), filename: 'ISS-1.xlsx' });
    const a = fakeRes(); const b = fakeRes();
    await ctrl.downloadPdf(u, 'p1', 'i1', a.res);
    await ctrl.downloadXls(u, 'p1', 'i1', b.res);
    expect(a.set.mock.calls[0][0]['Content-Type']).toBe('application/pdf');
    expect(b.set.mock.calls[0][0]).toEqual({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="ISS-1.xlsx"' });
  });
});

describe('ElementIssuesController and IssueLookupController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  it('looks up issues by element and the project of an issue', async () => {
    const svc = stub();
    expect(await new ElementIssuesController(svc as unknown as IssuesService).getByElement(u, 'e1')).toEqual({ data: { from: 'getByElement', args: ['c1', 'e1', 'u1'] }, error: null });
    expect(await new IssueLookupController(svc as unknown as IssuesService).lookup(u, 'i1')).toEqual({ data: { from: 'lookupProjectForIssue', args: ['c1', 'i1'] }, error: null });
  });
});
