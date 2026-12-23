import type { AuthenticatedUser } from '@engineeringos/types';
import { SubmittalsController } from './submittals.controller';
import type { SubmittalsService } from './submittals.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('SubmittalsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: SubmittalsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new SubmittalsController(svc as unknown as SubmittalsService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof SubmittalsController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getSummary', [u, 'p1'], 'getSummary', ['c1', 'p1', 'u1']],
    ['findOne', [u, 'p1', 's1'], 'findOne', ['c1', 'p1', 's1', 'u1']],
    ['update', [u, 'p1', 's1', dto], 'update', ['c1', 'p1', 's1', 'u1', dto]],
    ['delete', [u, 'p1', 's1'], 'delete', ['c1', 'p1', 's1']],
    ['bulkDelete', [u, 'p1', { ids: ['a'] }], 'bulkDelete', ['c1', 'p1', ['a']]],
  ];

  it.each(cases)('%s passes tenant, project and viewer to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the caller as viewer and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [{ id: 's1' }], page: 1, perPage: 20, total: 1, totalPages: 1 });
    const q = { page: 1, status: 'pending' } as never;
    expect(await ctrl.findAll(u, 'p1', q)).toEqual({ data: [{ id: 's1' }], meta: { page: 1, perPage: 20, total: 1, totalPages: 1 }, error: null });
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q, 'u1');
  });

  it('create is gated on document_approvals/create with no fallback; update on edit with manage_project_records', () => {
    const p = SubmittalsController.prototype;
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.create)).toEqual({ module: 'document_approvals', action: 'create', fallbackPermissions: [] });
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.update)).toEqual({ module: 'document_approvals', action: 'edit', fallbackPermissions: ['manage_project_records'] });
  });

  it('deletes require manage_project_records', () => {
    const p = SubmittalsController.prototype;
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.delete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDelete)).toEqual(['manage_project_records']);
  });
});
