import { ForbiddenException } from '@nestjs/common';
import type { Response } from 'express';
import { StreamableFile } from '@nestjs/common';
import type { AuthenticatedUser } from '@engineeringos/types';
import { RfisController } from './rfis.controller';
import type { RfisService } from './rfis.service';
import type { RfiExportService } from './rfi-export.service';
import type { RfiAttachmentsService } from './rfi-attachments.service';
import type { RfiCommentsService } from './rfi-comments.service';
import type { RfiNoticeLettersService } from './rfi-notice-letters.service';

// Every service method resolves to a tagged value so the test can see which
// method produced the controller's payload.
const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('RfisController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'engineering_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let exp: Record<string, jest.Mock>;
  let ctrl: RfisController;
  beforeEach(() => {
    svc = stub();
    exp = stub();
    // One stub stands in for RfisService and the attachment, comment and
    // notice-letter services, so the case table below names methods only.
    ctrl = new RfisController(
      svc as unknown as RfisService, exp as unknown as RfiExportService,
      svc as unknown as RfiAttachmentsService, svc as unknown as RfiCommentsService, svc as unknown as RfiNoticeLettersService,
      {} as never,
    );
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof RfisController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getSummary', [u, 'p1', 'subcontractor'], 'getSummary', ['c1', 'p1', 'subcontractor', 'u1']],
    ['findOne', [u, 'p1', 'r1'], 'findOne', ['c1', 'p1', 'r1', 'u1']],
    ['update', [u, 'p1', 'r1', dto], 'update', ['c1', 'p1', 'r1', 'u1', dto]],
    ['delete', [u, 'p1', 'r1'], 'delete', ['c1', 'p1', 'r1']],
    ['bulkDelete', [u, 'p1', { ids: ['a', 'b'] }], 'bulkDelete', ['c1', 'p1', ['a', 'b']]],
    ['getAttachmentUploadUrl', [u, 'p1', dto], 'getAttachmentUploadUrl', ['c1', 'p1', dto]],
    ['addAttachment', [u, 'p1', 'r1', dto], 'addAttachment', ['c1', 'p1', 'r1', 'u1', dto]],
    ['getAttachments', [u, 'p1', 'r1'], 'getAttachments', ['c1', 'p1', 'r1']],
    ['deleteAttachment', [u, 'p1', 'r1', 'a1'], 'deleteAttachment', ['c1', 'p1', 'r1', 'a1']],
    ['submit', [u, 'p1', 'r1'], 'submit', ['c1', 'p1', 'r1', 'u1', 'engineering_manager']],
    ['requestClarification', [u, 'p1', 'r1', dto], 'requestClarification', ['c1', 'p1', 'r1', 'u1', dto]],
    ['respond', [u, 'p1', 'r1', dto], 'respond', ['c1', 'p1', 'r1', 'u1', dto]],
    ['submitForReview', [u, 'p1', 'r1'], 'submitForReview', ['c1', 'p1', 'r1', 'u1']],
    ['decideReview', [u, 'p1', 'r1', dto], 'decideReview', ['c1', 'p1', 'r1', 'u1', dto]],
    ['close', [u, 'p1', 'r1', { organizationSlot: 'consultant' }], 'close', ['c1', 'p1', 'r1', 'u1', 'consultant']],
    ['markDrawingApplied', [u, 'p1', 'r1'], 'markDrawingApplied', ['c1', 'p1', 'r1', 'u1']],
    ['markDrawingNotApplied', [u, 'p1', 'r1'], 'markDrawingNotApplied', ['c1', 'p1', 'r1', 'u1']],
    ['markDrawingSentToSite', [u, 'p1', 'r1'], 'markDrawingSentToSite', ['c1', 'p1', 'r1', 'u1']],
    ['markDrawingNotSentToSite', [u, 'p1', 'r1'], 'markDrawingNotSentToSite', ['c1', 'p1', 'r1', 'u1']],
    ['remindDrawingUpdate', [u, 'p1', 'r1'], 'remindDrawingUpdate', ['c1', 'p1', 'r1', 'u1']],
    ['reopen', [u, 'p1', 'r1'], 'reopen', ['c1', 'p1', 'r1', 'u1']],
    ['addComment', [u, 'p1', 'r1', dto], 'addComment', ['c1', 'p1', 'r1', 'u1', dto]],
    ['getComments', [u, 'p1', 'r1'], 'getComments', ['c1', 'p1', 'r1']],
    ['getNoticeLetter', [u, 'p1', 'r1'], 'getNoticeLetter', ['c1', 'p1', 'r1']],
    ['upsertNoticeLetter', [u, 'p1', 'r1', dto], 'upsertNoticeLetter', ['c1', 'p1', 'r1', 'u1', dto]],
    ['shareNoticeLetter', [u, 'p1', 'r1'], 'shareNoticeLetter', ['c1', 'p1', 'r1', 'u1']],
  ];

  it.each(cases)('%s passes tenant, project and user to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it.each(['project_manager', 'project_director'] as const)('%s cannot create an RFI, typed or read from a file', async (companyRole) => {
    const refused = { ...u, companyRole };
    await expect(ctrl.create(refused, 'p1', dto)).rejects.toThrow(ForbiddenException);
    await expect(ctrl.getReadUploadUrl(refused, 'p1', dto)).rejects.toThrow(ForbiddenException);
    await expect(ctrl.readFile(refused, 'p1', dto)).rejects.toThrow(ForbiddenException);
    expect(svc.create).not.toHaveBeenCalled();
  });

  it('findAll passes the query and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [{ id: 'r1' }], page: 2, perPage: 10, total: 11, totalPages: 2 });
    const q = { page: 2, perPage: 10, status: 'open' } as never;
    const res = await ctrl.findAll(u, 'p1', q);
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q, 'u1');
    expect(res).toEqual({ data: [{ id: 'r1' }], meta: { page: 2, perPage: 10, total: 11, totalPages: 2 }, error: null });
  });

  const fakeRes = () => { const set = jest.fn(); return { res: { set } as unknown as Response, set }; };

  it('downloadPdf sets PDF headers with the export filename and streams the buffer', async () => {
    exp.generatePdf.mockResolvedValueOnce({ buffer: Buffer.from('pdf'), filename: 'RFI-1.pdf' });
    const { res, set } = fakeRes();
    const out = await ctrl.downloadPdf(u, 'p1', 'r1', res);
    expect(exp.generatePdf).toHaveBeenCalledWith('c1', 'p1', 'r1');
    expect(set).toHaveBeenCalledWith({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="RFI-1.pdf"' });
    expect(out).toBeInstanceOf(StreamableFile);
  });

  it('downloadXls adds an encoded warnings header only when there are warnings', async () => {
    exp.generateXls.mockResolvedValueOnce({ buffer: Buffer.from('x'), filename: 'RFI-1.xlsx', warnings: [] });
    const a = fakeRes();
    await ctrl.downloadXls(u, 'p1', 'r1', a.res);
    expect(a.set.mock.calls[0][0]).not.toHaveProperty('X-Export-Warnings');
    expect(a.set.mock.calls[0][0]).toMatchObject({ 'Content-Disposition': 'attachment; filename="RFI-1.xlsx"', 'Access-Control-Expose-Headers': 'X-Export-Warnings' });

    exp.generateXls.mockResolvedValueOnce({ buffer: Buffer.from('x'), filename: 'RFI-1.xlsx', warnings: ['logo missing'] });
    const b = fakeRes();
    const out = await ctrl.downloadXls(u, 'p1', 'r1', b.res);
    expect(JSON.parse(decodeURIComponent(b.set.mock.calls[0][0]['X-Export-Warnings']))).toEqual(['logo missing']);
    expect(out).toBeInstanceOf(StreamableFile);
  });

  it('downloadNoticeLetterPdf streams the notice letter PDF', async () => {
    exp.generateNoticeLetterPdf.mockResolvedValueOnce({ buffer: Buffer.from('l'), filename: 'letter.pdf' });
    const { res, set } = fakeRes();
    await ctrl.downloadNoticeLetterPdf(u, 'p1', 'r1', res);
    expect(exp.generateNoticeLetterPdf).toHaveBeenCalledWith('c1', 'p1', 'r1');
    expect(set.mock.calls[0][0]['Content-Disposition']).toBe('attachment; filename="letter.pdf"');
  });
});
