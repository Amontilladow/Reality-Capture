import type { AuthenticatedUser } from '@engineeringos/types';
import { ProjectContractorsController } from './project-contractors.controller';
import type { ProjectContractorsService } from './project-contractors.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('ProjectContractorsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: ProjectContractorsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new ProjectContractorsController(svc as unknown as ProjectContractorsService);
  });

  it('list turns includeInactive into a boolean only for the exact string "true"', async () => {
    await ctrl.list(u, 'p1', 'subcontractor', 'true');
    expect(svc.list).toHaveBeenLastCalledWith('c1', 'p1', { partyType: 'subcontractor', includeInactive: true });
    await ctrl.list(u, 'p1', undefined, 'yes');
    expect(svc.list).toHaveBeenLastCalledWith('c1', 'p1', { partyType: undefined, includeInactive: false });
  });

  it.each([
    ['create', [u, 'p1', { partyType: 'main_contractor', name: 'BuildCo' }], 'create', ['c1', 'p1', 'u1', 'main_contractor', 'BuildCo']],
    ['rename', [u, 'p1', 'k1', { name: 'BuildCo LLC' }], 'rename', ['c1', 'p1', 'k1', 'BuildCo LLC']],
    ['deactivate', [u, 'p1', 'k1'], 'setActive', ['c1', 'p1', 'k1', 'u1', false]],
    ['reactivate', [u, 'p1', 'k1'], 'setActive', ['c1', 'p1', 'k1', 'u1', true]],
  ] as Array<[keyof ProjectContractorsController, unknown[], string, unknown[]]>)('%s maps the route onto the registry service', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('remove deletes and confirms', async () => {
    expect(await ctrl.remove(u, 'p1', 'k1')).toEqual({ data: { deleted: true }, error: null });
    expect(svc.remove).toHaveBeenCalledWith('c1', 'p1', 'k1');
  });

  it('reuses the Drawings category: create to register, edit for every change, reads open', () => {
    const p = ProjectContractorsController.prototype;
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.create)).toEqual({ module: 'drawings', action: 'create', fallbackPermissions: ['manage_project_records'] });
    for (const h of [p.rename, p.deactivate, p.reactivate, p.remove]) {
      expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, h)).toEqual({ module: 'drawings', action: 'edit', fallbackPermissions: ['manage_project_records'] });
    }
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.list)).toBeUndefined();
  });
});
