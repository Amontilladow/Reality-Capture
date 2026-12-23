import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { QrLinksController, QrLinksPublicController } from './qr-links.controller';
import type { QrLinksService } from './qr-links.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});
const fakeRes = () => {
  const set = jest.fn();
  const redirect = jest.fn();
  return { res: { set, redirect } as unknown as Response, set, redirect };
};
const bytesFile = { kind: 'bytes', bytes: Buffer.from('pdf'), fileName: 'GA 01/rev"B".pdf', contentType: 'application/pdf' };
const redirectFile = { kind: 'redirect', url: 'https://storage.example/obj?sig=1', fileName: 'spec.pdf' };

describe('QrLinksController (signed in)', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: QrLinksController;
  beforeEach(() => {
    svc = stub();
    ctrl = new QrLinksController(svc as unknown as QrLinksService);
  });

  it('create, list, revoke and open pass the signed-in user through and wrap in ok()', async () => {
    const dto = { entityType: 'drawing', entityId: 'e1' } as never;
    expect(await ctrl.create(u, dto)).toEqual({ data: { from: 'create', args: [u, dto] }, error: null });
    expect(await ctrl.list(u, { entityType: 'document', entityId: 'e2' } as never)).toEqual({ data: { from: 'list', args: [u, 'document', 'e2'] }, error: null });
    expect(await ctrl.revoke(u, 'l1')).toEqual({ data: { from: 'revoke', args: [u, 'l1'] }, error: null });
    expect(await ctrl.open(u, 'tok')).toEqual({ data: { from: 'open', args: ['tok', u] }, error: null });
  });

  it('file answers a redirect as JSON (a script cannot follow it) instead of redirecting', async () => {
    svc.file.mockResolvedValueOnce(redirectFile);
    const { res, redirect } = fakeRes();
    expect(await ctrl.file(u, 'tok', undefined, res)).toEqual({ data: { url: redirectFile.url, fileName: 'spec.pdf' }, error: null });
    expect(svc.file).toHaveBeenCalledWith('tok', u);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('file streams bytes inline when asked, with a sanitized filename and no-store/nosniff headers', async () => {
    svc.file.mockResolvedValueOnce(bytesFile);
    const { res, set } = fakeRes();
    const out = await ctrl.file(u, 'tok', '1', res);
    expect(out).toBeInstanceOf(StreamableFile);
    expect(set).toHaveBeenCalledWith({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="GA 01_rev_B_.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('file defaults to an attachment and octet-stream when no content type is known', async () => {
    svc.file.mockResolvedValueOnce({ ...bytesFile, contentType: undefined, fileName: 'a.bin' });
    const { res, set } = fakeRes();
    await ctrl.file(u, 'tok', '0', res);
    expect(set.mock.calls[0][0]).toMatchObject({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="a.bin"' });
  });

  it('signed-in routes are not public; create/open/file are throttled', () => {
    const p = QrLinksController.prototype;
    for (const h of [p.create, p.list, p.revoke, p.open, p.file]) expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBeUndefined();
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.create)).toBe(30);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.open)).toBe(60);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.file)).toBe(30);
  });
});

describe('QrLinksPublicController (anonymous)', () => {
  let svc: Record<string, jest.Mock>;
  let ctrl: QrLinksPublicController;
  beforeEach(() => {
    svc = stub();
    ctrl = new QrLinksPublicController(svc as unknown as QrLinksService);
  });

  it('open resolves the token with no user', async () => {
    expect(await ctrl.open('tok')).toEqual({ data: { from: 'open', args: ['tok', null] }, error: null });
  });

  it('file issues a real 302 redirect for anonymous callers', async () => {
    svc.file.mockResolvedValueOnce(redirectFile);
    const { res, redirect } = fakeRes();
    expect(await ctrl.file('tok', undefined, res)).toBeUndefined();
    expect(svc.file).toHaveBeenCalledWith('tok', null);
    expect(redirect).toHaveBeenCalledWith(302, redirectFile.url);
  });

  it('file streams bytes as an attachment by default', async () => {
    svc.file.mockResolvedValueOnce(bytesFile);
    const { res, set } = fakeRes();
    expect(await ctrl.file('tok', undefined, res)).toBeInstanceOf(StreamableFile);
    expect(set.mock.calls[0][0]['Content-Disposition']).toBe('attachment; filename="GA 01_rev_B_.pdf"');
  });

  it('both routes are public, with tighter limits on the file', () => {
    const p = QrLinksPublicController.prototype;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.open)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.file)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.open)).toBe(60);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.file)).toBe(20);
  });
});
