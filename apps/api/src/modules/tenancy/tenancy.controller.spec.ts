import type { AuthenticatedUser } from '@engineeringos/types';
import { TenancyController } from './tenancy.controller';
import type { TenancyService } from './tenancy.service';
import type { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('TenancyController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'super_admin' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: TenancyController;
  let isOwner: jest.Mock;
  beforeEach(() => {
    svc = stub();
    isOwner = jest.fn(async () => false);
    ctrl = new TenancyController(svc as unknown as TenancyService, { isPlatformOwner: isOwner } as unknown as PlatformOwnerService);
  });

  describe('getCompany: plan and usage fields', () => {
    const row = {
      id: 'c1', name: 'Acme', slug: 'acme', settings: {},
      plan: 'enterprise', planTier: 'enterprise', planName: 'Enterprise', subscriptionStatus: 'active',
      storageUsedBytes: '0', storageLimitBytes: '107374182400',
    };

    it('are removed for anyone who is not the Platform Owner, a super admin included', async () => {
      svc.findById.mockResolvedValueOnce({ ...row });
      const res = (await ctrl.getCompany(u)) as { data: Record<string, unknown> };
      expect(svc.findById).toHaveBeenCalledWith('c1');
      expect(isOwner).toHaveBeenCalledWith(u);
      expect(res.data).toEqual({ id: 'c1', name: 'Acme', slug: 'acme', settings: {} });
    });

    it('are returned to the verified Platform Owner', async () => {
      isOwner.mockResolvedValueOnce(true);
      svc.findById.mockResolvedValueOnce({ ...row });
      const res = (await ctrl.getCompany(u)) as { data: Record<string, unknown> };
      expect(res.data).toEqual(row);
    });
  });

  it('register passes only the whitelisted registration fields and returns company + user only', async () => {
    svc.register.mockResolvedValueOnce({ company: { id: 'c9' }, user: { id: 'u9' }, tokens: { accessToken: 'secret' } });
    const dto = {
      companyName: 'Acme', slug: 'acme', adminEmail: 'a@acme.test', adminFirstName: 'A', adminLastName: 'B',
      adminPassword: 'pw-long-enough', inviteToken: 'inv', extra: 'ignored',
    };
    const res = await ctrl.register(dto as never);
    expect(svc.register).toHaveBeenCalledWith({
      companyName: 'Acme', slug: 'acme', adminEmail: 'a@acme.test', adminFirstName: 'A', adminLastName: 'B',
      adminPassword: 'pw-long-enough', inviteToken: 'inv',
    });
    expect(res).toEqual({ data: { company: { id: 'c9' }, user: { id: 'u9' } }, error: null });
  });

  it.each([
    ['updateSettings', [u, { timezone: 'Asia/Dubai' }], 'updateSettings', ['c1', { timezone: 'Asia/Dubai' }]],
    ['getSignupCode', [u], 'getSignupCode', ['c1']],
    ['regenerateSignupCode', [u], 'regenerateSignupCode', ['c1']],
  ] as Array<[keyof TenancyController, unknown[], string, unknown[]]>)('%s acts on the caller\'s own company only', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('register is public and throttled to 10/min; settings and signup-code routes are super_admin only', () => {
    const p = TenancyController.prototype;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.register)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.register)).toBe(10);
    for (const h of [p.updateSettings, p.getSignupCode, p.regenerateSignupCode]) {
      expect(Reflect.getMetadata(ROLES_KEY, h)).toEqual(['super_admin']);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBeUndefined();
    }
    expect(Reflect.getMetadata(ROLES_KEY, p.getCompany)).toBeUndefined();
  });
});
