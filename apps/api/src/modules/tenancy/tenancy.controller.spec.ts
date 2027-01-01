import type { AuthenticatedUser } from '@engineeringos/types';
import { TenancyController } from './tenancy.controller';
import type { TenancyService } from './tenancy.service';
import type { StorageService } from '../storage/storage.service';
import type { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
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
    ctrl = new TenancyController(svc as unknown as TenancyService, { isPlatformOwner: isOwner } as unknown as PlatformOwnerService, {} as StorageService);
  });

  describe('company logo', () => {
    const storage = { generateKey: jest.fn(() => 'c1/branding/company/x.png'), getUploadUrl: jest.fn(async (key: string) => ({ uploadUrl: 'put', storageKey: key })), getReadUrl: jest.fn(async (key: string) => `read:${key}`), getObjectSize: jest.fn(async () => 1000), deleteIfExists: jest.fn() };
    const withStorage = () => new TenancyController(svc as unknown as TenancyService, { isPlatformOwner: isOwner } as unknown as PlatformOwnerService, storage as unknown as StorageService);

    it('is uploaded and saved by a super admin only, and only by the platform owner while FORMA is tested', () => {
      for (const m of ['logoUploadUrl', 'saveLogo'] as const) {
        expect(Reflect.getMetadata(ROLES_KEY, TenancyController.prototype[m])).toEqual(['super_admin']);
        expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, TenancyController.prototype[m])).toBe('hidden');
      }
    });

    it('refuses another file type, and a key from another company', async () => {
      await expect(withStorage().logoUploadUrl(u, { filename: 'a.svg', sizeBytes: 10 })).rejects.toThrow('JPG or PNG');
      await expect(withStorage().saveLogo(u, { storageKey: 'c2/branding/company/x.png' })).rejects.toThrow();
      expect(svc.updateSettings ?? jest.fn()).not.toHaveBeenCalled();
    });

    it('signs only the company\'s own saved key', async () => {
      svc.findById.mockResolvedValueOnce({ id: 'c1', settings: { logoStorageKey: 'c1/branding/company/x.png' } });
      expect(((await withStorage().getCompany(u)) as { data: { logoUrl?: string } }).data.logoUrl).toBe('read:c1/branding/company/x.png');
      svc.findById.mockResolvedValueOnce({ id: 'c1', settings: { logoStorageKey: 'c2/branding/company/x.png' } });
      expect(((await withStorage().getCompany(u)) as { data: { logoUrl?: string } }).data.logoUrl).toBeUndefined();
    });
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
