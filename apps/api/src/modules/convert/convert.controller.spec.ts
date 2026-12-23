import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ConvertController } from './convert.controller';
import type { ConvertService } from './convert.service';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('ConvertController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: ConvertController;
  beforeEach(() => {
    svc = stub();
    ctrl = new ConvertController(svc as unknown as ConvertService);
  });

  it('formats and targets read the converter catalogue', async () => {
    expect(await ctrl.formats()).toEqual({ data: { from: 'listFormats', args: [] }, error: null });
    expect(await ctrl.targets('pdf')).toEqual({ data: { from: 'getTargets', args: ['pdf'] }, error: null });
  });

  it('uploadUrl scopes the upload to the caller and passes the declared size', async () => {
    const res = await ctrl.uploadUrl(u, { filename: 'plan.dwg', declaredSizeBytes: 1024 });
    expect(svc.getUploadUrl).toHaveBeenCalledWith('c1', 'u1', 'plan.dwg', 1024);
    expect(res.data).toEqual({ from: 'getUploadUrl', args: ['c1', 'u1', 'plan.dwg', 1024] });
  });

  it('run streams the converted file with an ASCII-safe name and the UTF-8 name in filename* and headers', async () => {
    svc.convert.mockResolvedValueOnce({ body: Buffer.from('zip'), filename: 'مخطط "A".zip', contentType: 'application/zip', files: 3 });
    const set = jest.fn();
    const dto = { storageKey: 'k', filename: 'مخطط.pdf', target: 'png' };
    const out = await ctrl.run(u, dto, { set } as unknown as Response);
    expect(svc.convert).toHaveBeenCalledWith('c1', 'u1', dto);
    expect(out).toBeInstanceOf(StreamableFile);
    const enc = encodeURIComponent('مخطط "A".zip');
    expect(set).toHaveBeenCalledWith({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="____ _A_.zip"; filename*=UTF-8''${enc}`,
      'X-Convert-Filename': enc,
      'X-Convert-Files': '3',
      'Access-Control-Expose-Headers': 'X-Convert-Filename, X-Convert-Files',
      'Cache-Control': 'no-store',
    });
  });

  it('upload and run are throttled', () => {
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', ConvertController.prototype.uploadUrl)).toBe(30);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', ConvertController.prototype.run)).toBe(20);
  });
});
