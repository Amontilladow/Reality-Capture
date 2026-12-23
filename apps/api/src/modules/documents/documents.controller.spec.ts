import type { AuthenticatedUser } from '@engineeringos/types';
import { DocumentsController, DocumentsPublicController } from './documents.controller';
import type { DocumentsService } from './documents.service';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('DocumentsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: DocumentsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new DocumentsController(svc as unknown as DocumentsService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof DocumentsController, unknown[], string, unknown[]]> = [
    ['getUploadUrl', [u, 'p1', { filename: 'spec.pdf', contentType: 'application/pdf' }], 'getUploadUrl', ['c1', 'p1', 'spec.pdf', 'application/pdf']],
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['findOne', [u, 'p1', 'd1'], 'findOne', ['c1', 'p1', 'd1']],
    ['link', [u, 'p1', 'd1', dto], 'link', ['c1', 'p1', 'd1', 'u1', dto]],
    ['createShare', [u, 'p1', 'd1', dto], 'createShare', ['c1', 'p1', 'd1', 'u1', dto]],
    ['listShares', [u, 'p1', 'd1'], 'listShares', ['c1', 'p1', 'd1']],
    ['revokeShare', [u, 'p1', 'd1', 's1'], 'revokeShare', ['c1', 'p1', 'd1', 's1', 'u1']],
  ];

  it.each(cases)('%s passes tenant, project and ids to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('findAll passes the list query and returns the paginated envelope', async () => {
    svc.findAll.mockResolvedValueOnce({ data: [{ id: 'd1' }], page: 1, perPage: 25, total: 1, totalPages: 1 });
    const q = { page: 1, docType: 'spec' } as never;
    expect(await ctrl.findAll(u, 'p1', q)).toEqual({ data: [{ id: 'd1' }], meta: { page: 1, perPage: 25, total: 1, totalPages: 1 }, error: null });
    expect(svc.findAll).toHaveBeenCalledWith('c1', 'p1', q);
  });

  it('every mutation and share route requires manage_project_records; reads are open to project members', () => {
    const p = DocumentsController.prototype;
    for (const h of [p.getUploadUrl, p.create, p.link, p.createShare, p.listShares, p.revokeShare]) {
      expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, h)).toEqual(['manage_project_records']);
    }
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.findAll)).toBeUndefined();
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.findOne)).toBeUndefined();
  });
});

describe('DocumentsPublicController', () => {
  it('getByToken resolves only by token, is public and throttled to 30/min', async () => {
    const svc = stub();
    const ctrl = new DocumentsPublicController(svc as unknown as DocumentsService);
    expect(await ctrl.getByToken('tok')).toEqual({ data: { from: 'getByToken', args: ['tok'] }, error: null });
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, DocumentsPublicController.prototype.getByToken)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', DocumentsPublicController)).toBe(30);
  });
});
