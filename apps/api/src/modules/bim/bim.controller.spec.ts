import type { AuthenticatedUser } from '@engineeringos/types';
import { BimController } from './bim.controller';
import type { BimService } from './bim.service';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { PROJECT_PERMISSION_KEY } from '../../common/decorators/require-project-permission.decorator';
import { FEATURE_KEY } from '../../common/decorators/require-feature.decorator';

// Every service method resolves to a tagged value so the test can see which
// method produced the controller's payload.
const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('BimController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'project_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: BimController;
  beforeEach(() => {
    svc = stub();
    ctrl = new BimController(svc as unknown as BimService);
  });

  const dto = { any: 'body' } as never;
  const cases: Array<[keyof BimController, unknown[], string, unknown[]]> = [
    ['getModels', [u, 'p1'], 'getModels', ['c1', 'p1']],
    ['getModelUploadUrl', [u, 'p1', { filename: 'a.ifc' }], 'getModelUploadUrl', ['c1', 'p1', 'a.ifc']],
    ['registerModel', [u, 'p1', dto], 'registerModel', ['c1', 'p1', 'u1', dto]],
    ['getModelStatus', [u, 'p1', 'm1'], 'getModelStatus', ['c1', 'p1', 'm1']],
    ['bulkDeleteModels', [u, 'p1', { ids: ['a', 'b'] }], 'bulkDeleteModels', ['c1', 'p1', ['a', 'b']]],
    ['reprocessModel', [u, 'p1', 'm1'], 'reprocessModel', ['c1', 'p1', 'm1']],
    ['getModelViewerData', [u, 'p1', 'm1'], 'getModelViewerData', ['c1', 'p1', 'm1']],
    ['getModelProvenance', [u, 'p1', 'm1'], 'getModelProvenance', ['c1', 'p1', 'm1']],
    ['getHierarchy', [u, 'p1', 'm1'], 'getHierarchy', ['c1', 'p1', 'm1']],
    ['getElementStatusMap', [u, 'p1', 'm1'], 'getElementStatusMap', ['c1', 'p1', 'm1']],
    ['getElementByGuid', [u, 'p1', 'm1', 'g1'], 'getElementByGuid', ['c1', 'p1', 'm1', 'g1']],
    ['getElement', [u, 'p1', 'e1'], 'getElement', ['c1', 'p1', 'e1']],
    ['updateStatus', [u, 'p1', 'e1', dto], 'updateElementStatus', ['c1', 'p1', 'e1', 'u1', dto]],
    ['getElementStatusHistory', [u, 'p1', 'e1'], 'getElementStatusHistory', ['c1', 'p1', 'e1']],
    ['linkCapture', [u, 'p1', 'e1', { captureId: 'cap1', linkType: 'evidence' }], 'linkCaptureToElement', ['c1', 'p1', 'cap1', 'e1', 'u1', 'evidence']],
    ['getCapturesForElement', [u, 'p1', 'e1'], 'getCapturesForElement', ['c1', 'p1', 'e1']],
    ['createPinForElement', [u, 'p1', 'e1', { name: 'Pin A', assignedTo: 'u2' }], 'createPinForElement', ['c1', 'p1', 'e1', 'u1', 'Pin A', 'u2']],
    ['getProgressSummary', [u, 'p1'], 'getProgressSummary', ['c1', 'p1']],
    ['getLevelProgressSummary', [u, 'p1'], 'getLevelProgressSummary', ['c1', 'p1']],
    ['upsertZoneProgress', [u, 'p1', 'l1', dto], 'upsertZoneProgress', ['c1', 'p1', 'l1', 'u1', dto]],
    ['getZoneProgressHistory', [u, 'p1', 'l1'], 'getZoneProgressHistory', ['c1', 'p1', 'l1']],
    ['saveEdits', [u, 'p1', 'm1', { edits: [{ op: 'deleteElement', guid: 'g' }], note: 'n' }], 'saveEditsAsNewVersion', ['c1', 'p1', 'm1', 'u1', [{ op: 'deleteElement', guid: 'g' }], 'n']],
    ['getIfcDownloadUrl', [u, 'p1', 'm1'], 'getIfcDownloadUrl', ['c1', 'p1', 'm1']],
    ['getModelTypes', [u, 'p1', 'm1', 'IFCWALL'], 'getModelTypes', ['c1', 'p1', 'm1', 'IFCWALL']],
  ];

  it.each(cases)('%s passes tenant, project and ids to the service and wraps the result in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('createPinForElement falls back to "Untitled pin" when no name is given', async () => {
    await ctrl.createPinForElement(u, 'p1', 'e1', { name: '' } as never);
    expect(svc.createPinForElement).toHaveBeenCalledWith('c1', 'p1', 'e1', 'u1', 'Untitled pin', undefined);
  });

  it('deleteModel deletes in the caller\'s tenant and returns a confirmation message', async () => {
    const res = await ctrl.deleteModel(u, 'p1', 'm1');
    expect(svc.deleteModel).toHaveBeenCalledWith('c1', 'p1', 'm1');
    expect(res).toEqual({ data: { message: 'BIM model deleted.' }, error: null });
  });

  it('getElements passes the list query and returns the paginated envelope', async () => {
    svc.getElements.mockResolvedValueOnce({ data: [{ id: 'e1' }], page: 1, perPage: 50, total: 1, totalPages: 1 });
    const q = { page: 1, modelId: 'm1', ifcType: 'IfcWall' } as never;
    const res = await ctrl.getElements(u, 'p1', q);
    expect(svc.getElements).toHaveBeenCalledWith('c1', 'p1', q);
    expect(res).toEqual({ data: [{ id: 'e1' }], meta: { page: 1, perPage: 50, total: 1, totalPages: 1 }, error: null });
  });

  it('the whole controller requires the bim subscription feature', () => {
    expect(Reflect.getMetadata(FEATURE_KEY, BimController)).toBe('bim');
  });

  const p = BimController.prototype;
  it.each([
    ['getModelUploadUrl', 'create'],
    ['registerModel', 'create'],
    ['reprocessModel', 'edit'],
    ['updateStatus', 'edit'],
    ['linkCapture', 'edit'],
    ['createPinForElement', 'edit'],
    ['upsertZoneProgress', 'edit'],
    ['saveEdits', 'edit'],
  ])('%s is gated on the bim category action %s with the manage_project_records fallback', (name, action) => {
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, p[name as keyof BimController])).toEqual({ module: 'bim', action, fallbackPermissions: ['manage_project_records'] });
  });

  it('deletes require the manage_project_records project permission', () => {
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.deleteModel)).toEqual(['manage_project_records']);
    expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, p.bulkDeleteModels)).toEqual(['manage_project_records']);
  });

  it('read routes carry no write gate', () => {
    for (const h of [p.getModels, p.getIfcDownloadUrl, p.getModelTypes, p.getElement, p.getElements, p.getProgressSummary, p.getZoneProgressHistory]) {
      expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, h)).toBeUndefined();
      expect(Reflect.getMetadata(PROJECT_PERMISSION_KEY, h)).toBeUndefined();
    }
  });
});
