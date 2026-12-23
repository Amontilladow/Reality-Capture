import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ProgressReportsController, ProgressReportsPublicController } from './progress-reports.controller';
import type { ProgressReportsService } from './progress-reports.service';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('ProgressReportsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: ProgressReportsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new ProgressReportsController(svc as unknown as ProgressReportsService);
  });

  it('get generates the report for the caller\'s company with the date range and optional scope', async () => {
    const res = await ctrl.get(u, 'p1', '2026-01-01', '2026-01-31', 'b1', 'l1');
    const expected = ['c1', 'p1', { dateFrom: '2026-01-01', dateTo: '2026-01-31', buildingId: 'b1', levelId: 'l1' }];
    expect(svc.generate).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: 'generate', args: expected }, error: null });
  });

  it('getPdf sets PDF download headers with the generated filename and streams the buffer', async () => {
    svc.generatePdf.mockResolvedValueOnce({ buffer: Buffer.from('pdf'), filename: 'Progress-Jan.pdf' });
    const set = jest.fn();
    const out = await ctrl.getPdf(u, 'p1', '2026-01-01', '2026-01-31', undefined, undefined, { set } as unknown as Response);
    expect(svc.generatePdf).toHaveBeenCalledWith('c1', 'p1', { dateFrom: '2026-01-01', dateTo: '2026-01-31', buildingId: undefined, levelId: undefined });
    expect(set).toHaveBeenCalledWith({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="Progress-Jan.pdf"' });
    expect(out).toBeInstanceOf(StreamableFile);
  });

  it.each([
    ['createShare', [u, 'p1', { expiresInDays: 7 }], 'createShare', ['c1', 'p1', 'u1', { expiresInDays: 7 }]],
    ['listShares', [u, 'p1'], 'listShares', ['c1', 'p1']],
    ['revokeShare', [u, 'p1', 's1'], 'revokeShare', ['c1', 'p1', 's1', 'u1']],
  ] as Array<[keyof ProgressReportsController, unknown[], string, unknown[]]>)('%s passes tenant, project and user through and wraps it in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('share management requires manage_project_records; viewing the report does not', () => {
    const p = ProgressReportsController.prototype;
    for (const h of [p.createShare, p.listShares, p.revokeShare]) expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, h)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.get)).toBeUndefined();
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.getPdf)).toBeUndefined();
  });
});

describe('ProgressReportsPublicController', () => {
  it('getByToken generates the report from the token alone; public and throttled to 30/min', async () => {
    const svc = stub();
    const ctrl = new ProgressReportsPublicController(svc as unknown as ProgressReportsService);
    expect(await ctrl.getByToken('tok')).toEqual({ data: { from: 'generateByToken', args: ['tok'] }, error: null });
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, ProgressReportsPublicController.prototype.getByToken)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', ProgressReportsPublicController)).toBe(30);
  });
});
