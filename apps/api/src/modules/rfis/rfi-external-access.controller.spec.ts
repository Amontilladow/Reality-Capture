import type { AuthenticatedUser } from '@engineeringos/types';
import { RfiExternalAccessController, RfiExternalAccessPublicController } from './rfi-external-access.controller';
import type { RfiExternalAccessService } from './rfi-external-access.service';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('RfiExternalAccessController (internal)', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: RfiExternalAccessController;
  beforeEach(() => {
    svc = stub();
    ctrl = new RfiExternalAccessController(svc as unknown as RfiExternalAccessService);
  });

  const dto = { email: 'x@y.z', action: 'respond' } as never;
  it.each([
    ['generate', [u, 'p1', 'r1', dto], 'generate', ['c1', 'p1', 'r1', 'u1', dto]],
    ['list', [u, 'p1', 'r1'], 'list', ['c1', 'p1', 'r1']],
    ['revoke', [u, 'p1', 'r1', 'a1'], 'revoke', ['c1', 'p1', 'r1', 'a1', 'u1']],
  ] as Array<[keyof RfiExternalAccessController, unknown[], string, unknown[]]>)('%s passes tenant, project, RFI and user to the service', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('every internal route requires manage_rfis and none is public', () => {
    const p = RfiExternalAccessController.prototype;
    for (const h of [p.generate, p.list, p.revoke]) {
      expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, h)).toEqual(['manage_rfis']);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBeUndefined();
    }
  });
});

describe('RfiExternalAccessPublicController (token-only)', () => {
  let svc: Record<string, jest.Mock>;
  let ctrl: RfiExternalAccessPublicController;
  beforeEach(() => {
    svc = stub();
    ctrl = new RfiExternalAccessPublicController(svc as unknown as RfiExternalAccessService);
  });

  const dto = { body: 'answer' } as never;
  it.each([
    ['getByToken', ['tok'], 'getByToken', ['tok']],
    ['respond', ['tok', dto], 'respondExternal', ['tok', dto]],
    ['review', ['tok', dto], 'reviewExternal', ['tok', dto]],
    ['comment', ['tok', dto], 'commentExternal', ['tok', dto]],
  ] as Array<[keyof RfiExternalAccessPublicController, unknown[], string, unknown[]]>)('%s hands only the token and body to the service', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('every route is public and the controller is throttled to 30/min', () => {
    const p = RfiExternalAccessPublicController.prototype;
    for (const h of [p.getByToken, p.respond, p.review, p.comment]) expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', RfiExternalAccessPublicController)).toBe(30);
  });
});
