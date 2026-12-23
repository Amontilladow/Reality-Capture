import type { AuthenticatedUser } from '@engineeringos/types';
import { CadAdminController } from './cad-admin.controller';
import type { CadAgentsService } from './cad-agents.service';
import type { CadJobsService } from './cad-jobs.service';
import { ENGINEERING_TOOLS_KEY, PlatformOwnerGuard } from '../../common/platform-owner/platform-owner.guard';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { CadAdminAccessGuard } from './cad-admin-access.guard';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('CadAdminController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let agents: Record<string, jest.Mock>;
  let jobs: Record<string, jest.Mock>;
  let ctrl: CadAdminController;
  beforeEach(() => {
    agents = stub();
    jobs = stub();
    ctrl = new CadAdminController(agents as unknown as CadAgentsService, jobs as unknown as CadJobsService);
  });

  it.each([
    ['createCode', [u, { label: 'WS-1' }], 'agents', 'createEnrollmentCode', ['c1', 'u1', 'WS-1']],
    ['list', [u], 'agents', 'list', ['c1']],
    ['update', [u, 'a1', { enabled: false }], 'agents', 'update', ['c1', 'a1', 'u1', { enabled: false }]],
    ['revoke', [u, 'a1', { reason: 'stolen' }], 'agents', 'revoke', ['c1', 'a1', 'u1', 'stolen']],
    ['retry', [u, 'j1'], 'jobs', 'retry', ['c1', 'j1', 'u1']],
    ['cancel', [u, 'j1'], 'jobs', 'cancel', ['c1', 'j1', 'u1']],
  ] as Array<[keyof CadAdminController, unknown[], 'agents' | 'jobs', string, unknown[]]>)('%s acts in the admin\'s own company', async (method, args, which, svcMethod, expected) => {
    const target = which === 'jobs' ? jobs : agents;
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(target[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it.each([
    ['failed', 'failed'], ['recent', 'recent'], [undefined, 'queue'], ['anything', 'queue'],
  ])('jobsList view=%s lists the %s view', async (view, expected) => {
    await ctrl.jobsList(u, view);
    expect(jobs.adminList).toHaveBeenCalledWith('c1', expected);
  });

  it('is an engineering tool behind the platform-owner guard, then the CAD admin access guard (no weight-only role gate)', () => {
    expect(Reflect.getMetadata(ENGINEERING_TOOLS_KEY, CadAdminController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', CadAdminController)).toEqual([PlatformOwnerGuard, CadAdminAccessGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, CadAdminController)).toBeUndefined();
  });
});
