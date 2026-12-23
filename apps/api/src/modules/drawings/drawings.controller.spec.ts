import type { AuthenticatedUser } from '@engineeringos/types';
import { DrawingsController } from './drawings.controller';
import type { DrawingsService } from './drawings.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('DrawingsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: DrawingsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new DrawingsController(svc as unknown as DrawingsService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof DrawingsController, unknown[], string, unknown[]]> = [
    ['getUploadUrl', [u, 'p1', { filename: 'GA-01.pdf' }], 'getUploadUrl', ['c1', 'p1', 'GA-01.pdf']],
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['findAll', [u, 'p1', 'lvl1'], 'findAll', ['c1', 'p1', 'lvl1']],
    ['findAll', [u, 'p1'], 'findAll', ['c1', 'p1', undefined]],
    ['searchProjectPins', [u, 'p1', 'door'], 'searchProjectPins', ['c1', 'p1', 'door']],
    ['findOne', [u, 'p1', 'd1'], 'findOne', ['c1', 'p1', 'd1']],
    ['getFloorPlanData', [u, 'p1', 'd1'], 'getFloorPlanData', ['c1', 'p1', 'd1']],
    ['bulkDeleteDrawings', [u, 'p1', { ids: ['a', 'b'] }], 'bulkDelete', ['c1', 'p1', ['a', 'b']]],
    ['linkCapture', [u, 'p1', 'd1', dto], 'linkCapture', ['c1', 'p1', 'd1', 'u1', dto]],
    ['unlinkCapture', [u, 'p1', 'd1', 'cap1'], 'unlinkCapture', ['c1', 'p1', 'd1', 'cap1']],
    ['createPin', [u, 'p1', 'd1', dto], 'createPin', ['c1', 'p1', 'd1', 'u1', dto]],
    ['getPins', [u, 'p1', 'd1'], 'getPins', ['c1', 'p1', 'd1']],
  ];

  it.each(cases)('%s passes tenant, project and ids to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('deleteDrawing deletes in the caller\'s tenant and returns a confirmation', async () => {
    expect(await ctrl.deleteDrawing(u, 'p1', 'd1')).toEqual({ data: { message: 'Drawing deleted.' }, error: null });
    expect(svc.delete).toHaveBeenCalledWith('c1', 'p1', 'd1');
  });

  it('deletePin deletes the pin on that drawing and returns a confirmation', async () => {
    expect(await ctrl.deletePin(u, 'p1', 'd1', 'loc1')).toEqual({ data: { message: 'Pin deleted.' }, error: null });
    expect(svc.deletePin).toHaveBeenCalledWith('c1', 'p1', 'd1', 'loc1');
  });

  const p = DrawingsController.prototype;
  it.each([
    ['getUploadUrl', 'create'], ['create', 'create'],
    ['deletePin', 'edit'], ['linkCapture', 'edit'], ['unlinkCapture', 'edit'], ['createPin', 'edit'],
  ])('%s is gated on drawings/%s with the manage_project_records fallback', (name, action) => {
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p[name as keyof DrawingsController])).toEqual({
      module: 'drawings', action, fallbackPermissions: ['manage_project_records'],
    });
  });

  it('drawing deletes require manage_project_records; reads are ungated', () => {
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.deleteDrawing)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDeleteDrawings)).toEqual(['manage_project_records']);
    for (const h of [p.findAll, p.findOne, p.getPins, p.getFloorPlanData]) {
      expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, h)).toBeUndefined();
      expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, h)).toBeUndefined();
    }
  });
});
