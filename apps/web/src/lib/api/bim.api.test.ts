import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn(),
}));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPatch, apiPost } from './client';
import * as bim from './bim.api';

const get = vi.mocked(apiGet);
const post = vi.mocked(apiPost);
const patch = vi.mocked(apiPatch);
const del = vi.mocked(apiDelete);
const getMeta = vi.mocked(apiGetWithMeta);

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue('get-result');
  post.mockResolvedValue('post-result');
  patch.mockResolvedValue('patch-result');
  del.mockResolvedValue('del-result');
  getMeta.mockResolvedValue({ data: [], meta: undefined });
});

describe('bim.api reads', () => {
  it.each([
    ['listBimModels', () => bim.listBimModels('p1'), '/projects/p1/bim/models'],
    ['getModelStatus', () => bim.getModelStatus('p1', 'm1'), '/projects/p1/bim/models/m1/status'],
    ['getModelViewerData', () => bim.getModelViewerData('p1', 'm1'), '/projects/p1/bim/models/m1/viewer-data'],
    ['getModelHierarchy', () => bim.getModelHierarchy('p1', 'm1'), '/projects/p1/bim/models/m1/hierarchy'],
    ['getElement', () => bim.getElement('p1', 'e1'), '/projects/p1/bim/elements/e1'],
    ['getElementByGuid', () => bim.getElementByGuid('p1', 'm1', 'GUID$1'), '/projects/p1/bim/models/m1/elements/by-guid/GUID$1'],
    ['getElementStatusHistory', () => bim.getElementStatusHistory('p1', 'e1'), '/projects/p1/bim/elements/e1/status-history'],
    ['getElementStatusMap', () => bim.getElementStatusMap('p1', 'm1'), '/projects/p1/bim/models/m1/elements/status-map'],
    ['getLevelProgressSummary', () => bim.getLevelProgressSummary('p1'), '/projects/p1/bim/progress/levels'],
    ['getZoneProgressHistory', () => bim.getZoneProgressHistory('p1', 'l1'), '/projects/p1/bim/zones/l1/progress-history'],
    ['getCapturesForElement', () => bim.getCapturesForElement('p1', 'e1'), '/projects/p1/bim/elements/e1/captures'],
    ['getIssuesForElement', () => bim.getIssuesForElement('e1'), '/elements/e1/issues'],
  ])('%s GETs the right endpoint and returns its data', async (_name, call, url) => {
    await expect(call()).resolves.toBe('get-result');
    expect(get).toHaveBeenCalledWith(url);
  });

  it('lists elements with the query as params', async () => {
    const query = { page: 2, perPage: 50, modelId: 'm1', ifcType: 'IfcWall', search: 'core' };
    await bim.listElements('p1', query);
    expect(getMeta).toHaveBeenCalledWith('/projects/p1/bim/elements', { params: query });
  });
});

describe('bim.api writes', () => {
  it('deletes one model and bulk-deletes several by id', async () => {
    await expect(bim.deleteBimModel('p1', 'm1')).resolves.toBe('del-result');
    expect(del).toHaveBeenCalledWith('/projects/p1/bim/models/m1');
    await bim.bulkDeleteBimModels('p1', ['a', 'b']);
    expect(post).toHaveBeenCalledWith('/projects/p1/bim/models/bulk-delete', { ids: ['a', 'b'] });
  });

  it('reprocesses a model and creates a pin for an element', async () => {
    await bim.reprocessModel('p1', 'm1');
    expect(post).toHaveBeenCalledWith('/projects/p1/bim/models/m1/reprocess');
    await bim.createPinForElement('p1', 'e1', 'Pin A');
    expect(post).toHaveBeenCalledWith('/projects/p1/bim/elements/e1/pins', { name: 'Pin A' });
  });

  it('patches element status and zone progress with the dto', async () => {
    const dto = { status: 'complete', completionPct: 100, captureId: 'c1' };
    await expect(bim.updateElementStatus('p1', 'e1', dto)).resolves.toBe('patch-result');
    expect(patch).toHaveBeenCalledWith('/projects/p1/bim/elements/e1/status', dto);
    await bim.upsertZoneProgress('p1', 'l1', { status: 'in_progress' });
    expect(patch).toHaveBeenCalledWith('/projects/p1/bim/zones/l1/progress', { status: 'in_progress' });
  });

  it('uploads a model: asks for a URL, PUTs the bytes as octet-stream, registers it as IFC and reports percent progress', async () => {
    post
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'models/k1' })
      .mockResolvedValueOnce({ id: 'm9', name: 'Tower' });
    const put = vi.mocked(axios.put).mockImplementation(async (_url, _body, config) => {
      config?.onUploadProgress?.({ loaded: 1, total: 4 } as never);
      return {} as never;
    });
    const onProgress = vi.fn();
    const file = new File(['ifc-bytes'], 'tower.ifc', { type: '' });

    const model = await bim.uploadBimModel('p1', file, 'Tower', onProgress);

    expect(model).toEqual({ id: 'm9', name: 'Tower' });
    expect(post).toHaveBeenNthCalledWith(1, '/projects/p1/bim/models/upload-url', { filename: 'tower.ifc' });
    expect(put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'application/octet-stream' } }));
    expect(post).toHaveBeenNthCalledWith(2, '/projects/p1/bim/models', { name: 'Tower', storageKey: 'models/k1', format: 'IFC', originalFilename: 'tower.ifc' });
    expect(onProgress).toHaveBeenCalledWith(25);
  });
});

describe('construction status options', () => {
  it('offers four statuses, each with a colour', () => {
    expect(bim.CONSTRUCTION_STATUS_OPTIONS.map((o) => o.value)).toEqual(['not_started', 'in_progress', 'complete', 'defective']);
    for (const o of bim.CONSTRUCTION_STATUS_OPTIONS) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(bim.CONSTRUCTION_STATUS_COLORS[o.value]).toMatch(/^#[0-9A-F]{6}$/i);
    }
    expect(bim.CONSTRUCTION_STATUS_COLORS.complete).toBe('#22C55E');
    expect(bim.CONSTRUCTION_STATUS_COLORS.defective).toBe('#EF4444');
    expect(new Set(Object.values(bim.CONSTRUCTION_STATUS_COLORS)).size).toBe(4);
  });
});
