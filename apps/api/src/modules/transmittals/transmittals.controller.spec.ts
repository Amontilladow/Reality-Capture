import type { AuthenticatedUser } from '@engineeringos/types';
import { TransmittalsController } from './transmittals.controller';
import type { TransmittalsService } from './transmittals.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('TransmittalsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: TransmittalsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new TransmittalsController(svc as unknown as TransmittalsService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof TransmittalsController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getSummary', [u, 'p1'], 'getSummary', ['c1', 'p1']],
    ['findOne', [u, 'p1', 't1'], 'findOne', ['c1', 'p1', 't1']],
    ['update', [u, 'p1', 't1', dto], 'update', ['c1', 'p1', 't1', dto]],
    ['delete', [u, 'p1', 't1'], 'delete', ['c1', 'p1', 't1']],
    ['bulkDelete', [u, 'p1', { ids: ['a'] }], 'bulkDelete', ['c1', 'p1', ['a']]],
  ];

  it.each(cases)('%s passes tenant and project to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the list query and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [], page: 3, perPage: 10, total: 20, totalPages: 2 });
    const q = { page: 3, purpose: 'for_approval' } as never;
    expect(await ctrl.findAll(u, 'p1', q)).toEqual({ data: [], meta: { page: 3, perPage: 10, total: 20, totalPages: 2 }, error: null });
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q);
  });

  it('shares the Document Approvals gates with submittals', () => {
    const p = TransmittalsController.prototype;
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.create)).toEqual({ module: 'document_approvals', action: 'create', fallbackPermissions: [] });
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.update)).toEqual({ module: 'document_approvals', action: 'edit', fallbackPermissions: ['manage_project_records'] });
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.delete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDelete)).toEqual(['manage_project_records']);
  });
});
