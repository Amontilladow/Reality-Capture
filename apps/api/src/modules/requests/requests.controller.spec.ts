import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { RequestsController } from './requests.controller';
import type { RequestsService } from './requests.service';
import { IT_BUNDLES, IT_ITEMS, LEAVE_TYPES, TEAMS } from './request-rules';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('RequestsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: RequestsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new RequestsController(svc as unknown as RequestsService);
  });

  it('meta combines the caller\'s request types and roles with the static rule catalogues', async () => {
    svc.listTypes.mockResolvedValueOnce([{ key: 'leave' }]);
    svc.myRoles.mockResolvedValueOnce(['hr']);
    expect(await ctrl.meta(u)).toEqual({
      data: { types: [{ key: 'leave' }], leaveTypes: LEAVE_TYPES, itItems: IT_ITEMS, itBundles: IT_BUNDLES, teams: TEAMS, myRoles: ['hr'] },
      error: null,
    });
    expect(svc.listTypes).toHaveBeenCalledWith(u);
    expect(svc.myRoles).toHaveBeenCalledWith(u);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof RequestsController, unknown[], string, unknown[]]> = [
    ['mine', [u, 'it'], 'listMine', [u, 'it']],
    ['inbox', [u, undefined], 'inbox', [u, undefined]],
    ['roles', [u], 'listRoleHolders', [u]],
    ['setRole', [u, 'hr_manager', { emails: ['a@b.c'] }], 'setRoleHolders', [u, 'hr_manager', ['a@b.c']]],
    ['directors', [u, 'p1'], 'getProjectDirectors', [u, 'p1']],
    ['setDirectors', [u, 'p1', { userIds: ['u2'] }], 'setProjectDirectors', [u, 'p1', ['u2']]],
    ['createType', [u, dto], 'createType', [u, dto]],
    ['updateType', [u, 't1', dto], 'updateType', [u, 't1', dto]],
    ['profile', [u, 'u2'], 'getProfile', [u, 'u2']],
    ['setProfile', [u, 'u2', dto], 'upsertProfile', [u, 'u2', dto]],
    ['signature', [u], 'getSignature', [u]],
    ['setSignature', [u, { dataUrl: 'data:image/png;base64,AA' }], 'setSignature', [u, 'data:image/png;base64,AA']],
    ['removeSignature', [u], 'removeSignature', [u]],
    ['create', [u, dto], 'create', [u, dto]],
    ['get', [u, 'r1'], 'get', [u, 'r1']],
    ['edit', [u, 'r1', { data: { days: 2 } }], 'editData', [u, 'r1', { days: 2 }]],
    ['cancel', [u, 'r1'], 'cancel', [u, 'r1']],
    ['hr', [u, 'r1', { hr: { balance: 10 } }], 'updateHrData', [u, 'r1', { balance: 10 }]],
    ['approve', [u, 'r1', 's1', { comment: 'ok' }], 'decide', [u, 'r1', 's1', 'approve', { comment: 'ok' }]],
    ['reject', [u, 'r1', 's1', { comment: 'no' }], 'decide', [u, 'r1', 's1', 'reject', { comment: 'no' }]],
  ];

  it.each(cases)('%s acts as the signed-in user (never a user id from the body) and wraps it in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('pdf streams the request PDF with download headers', async () => {
    svc.pdf.mockResolvedValueOnce({ buffer: Buffer.from('%PDF'), filename: 'Leave-001.pdf' });
    const set = jest.fn();
    const out = await ctrl.pdf(u, 'r1', { set } as unknown as Response);
    expect(svc.pdf).toHaveBeenCalledWith(u, 'r1');
    expect(set).toHaveBeenCalledWith({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="Leave-001.pdf"' });
    expect(out).toBeInstanceOf(StreamableFile);
  });
});
