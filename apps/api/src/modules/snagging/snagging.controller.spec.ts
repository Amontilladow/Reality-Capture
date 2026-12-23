import type { AuthenticatedUser } from '@engineeringos/types';
import { SnaggingController } from './snagging.controller';
import type { SnaggingService } from './snagging.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('SnaggingController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'engineering_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: SnaggingController;
  beforeEach(() => {
    svc = stub();
    ctrl = new SnaggingController(svc as unknown as SnaggingService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof SnaggingController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getSummary', [u, 'p1'], 'getSummary', ['c1', 'p1']],
    ['findOne', [u, 'p1', 's1'], 'findOne', ['c1', 'p1', 's1']],
    ['update', [u, 'p1', 's1', dto], 'update', ['c1', 'p1', 's1', 'u1', dto]],
    ['delete', [u, 'p1', 's1'], 'delete', ['c1', 'p1', 's1']],
    ['bulkDelete', [u, 'p1', { ids: ['a', 'b'] }], 'bulkDelete', ['c1', 'p1', ['a', 'b']]],
    ['getActivities', [u, 'p1', 's1'], 'getActivities', ['c1', 'p1', 's1']],
    ['addActivity', [u, 'p1', 's1', dto], 'addActivity', ['c1', 'p1', 's1', 'u1', dto]],
    ['forward', [u, 'p1', 's1', dto], 'forward', ['c1', 'p1', 's1', 'u1', dto]],
    ['verify', [u, 'p1', 's1'], 'verify', ['c1', 'p1', 's1', 'u1']],
    ['forceStatus', [u, 'p1', 's1', dto], 'forceStatus', ['c1', 'p1', 's1', 'u1', dto]],
    ['getAttachmentUploadUrl', [u, 'p1', dto], 'getAttachmentUploadUrl', ['c1', 'p1', dto]],
    ['addAttachment', [u, 'p1', 's1', dto], 'addAttachment', ['c1', 'p1', 's1', 'u1', dto]],
  ];

  it.each(cases)('%s passes tenant, project and user to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the list query and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [{ id: 's1' }], page: 2, perPage: 10, total: 11, totalPages: 2 });
    const q = { page: 2, status: 'open', priority: 'high' } as never;
    const res = await ctrl.findAll(u, 'p1', q);
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q);
    expect(res).toEqual({ data: [{ id: 's1' }], meta: { page: 2, perPage: 10, total: 11, totalPages: 2 }, error: null });
  });

  const p = SnaggingController.prototype;
  it('create is gated on issues_snags/create with no discretionary fallback', () => {
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.create)).toEqual({ module: 'issues_snags', action: 'create', fallbackPermissions: [] });
  });

  it('update is gated on issues_snags/edit with the manage_project_records fallback', () => {
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.update)).toEqual({ module: 'issues_snags', action: 'edit', fallbackPermissions: ['manage_project_records'] });
  });

  it('verify accepts either manage_project_records or the narrower verify_snag_items grant', () => {
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.verify)).toEqual({
      module: 'issues_snags', action: 'approve', fallbackPermissions: ['manage_project_records', 'verify_snag_items'],
    });
  });

  it('deletes require manage_project_records and force-status is limited to admins/engineering managers', () => {
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.delete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDelete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(ROLES_KEY, p.forceStatus)).toEqual(['company_admin', 'engineering_manager']);
  });
});
