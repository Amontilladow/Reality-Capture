import type { AuthenticatedUser } from '@engineeringos/types';
import { QaInspectionsController } from './qa-inspections.controller';
import type { QaInspectionsService } from './qa-inspections.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('QaInspectionsController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'qa_qc_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: QaInspectionsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new QaInspectionsController(svc as unknown as QaInspectionsService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof QaInspectionsController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getSummary', [u, 'p1'], 'getSummary', ['c1', 'p1']],
    ['findOne', [u, 'p1', 'q1'], 'findOne', ['c1', 'p1', 'q1']],
    ['update', [u, 'p1', 'q1', dto], 'update', ['c1', 'p1', 'q1', 'u1', dto, 'qa_qc_manager']],
    ['delete', [u, 'p1', 'q1'], 'delete', ['c1', 'p1', 'q1']],
    ['bulkDelete', [u, 'p1', { ids: ['a', 'b'] }], 'bulkDelete', ['c1', 'p1', ['a', 'b']]],
  ];

  it.each(cases)('%s passes tenant, project and caller to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the list query and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [{ id: 'q1' }], page: 1, perPage: 20, total: 1, totalPages: 1 });
    const q = { page: 1, status: 'open' } as never;
    expect(await ctrl.findAll(u, 'p1', q)).toEqual({ data: [{ id: 'q1' }], meta: { page: 1, perPage: 20, total: 1, totalPages: 1 }, error: null });
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q);
  });

  it('carries the QAQC checklist category gates and record-management delete permission', () => {
    const p = QaInspectionsController.prototype;
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.create)).toEqual({ module: 'qaqc_checklists', action: 'create', fallbackPermissions: [] });
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.update)).toEqual({ module: 'qaqc_checklists', action: 'edit', fallbackPermissions: ['manage_project_records'] });
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.delete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDelete)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p.findOne)).toBeUndefined();
  });
});
