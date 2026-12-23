import { BadRequestException } from '@nestjs/common';
import type { Queue } from 'bull';
import { validateEditSet } from './bim-edits.validation';
import { BimService } from './bim.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { IssuesService } from '../issues/issues.service';

const G = '3g46_woBL6sugXeY5_WP6n';

describe('validateEditSet', () => {
  it('keeps only known fields for every operation', () => {
    const out = validateEditSet([
      { op: 'setAttribute', guid: G, attribute: 'Name', value: 'W1', extra: 'x' },
      { op: 'setProperty', guid: G, key: 'Pset.A', value: 5, valueType: 'real' },
      { op: 'deleteProperty', guid: G, pset: 'Pset', name: 'B' },
      { op: 'deleteElement', guid: G },
      { op: 'move', guid: G, dx: 0.5 },
      { op: 'setType', guid: G, typeGuid: G },
    ]);
    expect(out[0]).toEqual({ op: 'setAttribute', guid: G, attribute: 'Name', value: 'W1' });
    expect(out[4]).toEqual({ op: 'move', guid: G, dx: 0.5, dy: 0, dz: 0 });
    expect(out).toHaveLength(6);
  });

  it.each([
    [[], /no changes/],
    [[{ op: 'deleteElement', guid: 'short' }], /GlobalId/],
    [[{ op: 'setAttribute', guid: G, attribute: 'GlobalId', value: 'x' }], /can't be edited/],
    [[{ op: 'setProperty', guid: G, value: 1 }], /name the property/],
    [[{ op: 'setProperty', guid: G, key: 'A.B', value: { a: 1 } }], /value must be/],
    [[{ op: 'move', guid: G, dx: 0, dy: 0, dz: 0 }], /zero/],
    [[{ op: 'move', guid: G, dx: 1e9 }], /at most/],
    [[{ op: 'drop', guid: G }], /unknown change/],
  ])('rejects %j', (edits, message) => {
    expect(() => validateEditSet(edits)).toThrow(BadRequestException);
    expect(() => validateEditSet(edits)).toThrow(message as RegExp);
  });
});

describe('BimService.saveEditsAsNewVersion', () => {
  function setup(parent: Record<string, unknown>) {
    const inserted: unknown[][] = [];
    const sql = Object.assign(
      jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        if (text.includes('MAX(version)')) return [{ maxVersion: 2 }];
        if (text.includes('INSERT INTO bim_models')) { inserted.push(values); return [{ id: 'new-model', version: 3 }]; }
        return [];
      }),
      {},
    );
    let call = 0;
    const db = {
      withTenant: jest.fn(async (_c: string, fn: (s: unknown) => unknown) => {
        call++;
        if (call === 1) return [parent]; // getModel
        return fn(sql);
      }),
    };
    const storage = { generateKey: jest.fn((_c: string, _p: string, _f: string, name: string) => `c1/p1/captures/${name}`) };
    const queue = { add: jest.fn(async () => ({ id: 'job-1' })) };
    const svc = new BimService(db as unknown as DatabaseService, storage as unknown as StorageService, {} as IssuesService, queue as unknown as Queue);
    return { svc, queue, inserted, storage };
  }

  it('creates the next version and queues the edit job against the parent file', async () => {
    const { svc, queue, inserted, storage } = setup({ id: 'm1', status: 'ready', storageKey: 'c1/p1/captures/villa.ifc', name: 'Villa (v2)', originalFilename: 'Villa (v2).ifc', rootModelId: 'm0' });
    const row = await svc.saveEditsAsNewVersion('c1', 'p1', 'm1', 'u1', [{ op: 'deleteElement', guid: G }], '  removed wall ');
    expect(row).toEqual({ id: 'new-model', version: 3 });
    expect(storage.generateKey).toHaveBeenCalledWith('c1', 'p1', 'captures', 'Villa (v3).ifc');
    expect(inserted[0]).toEqual(expect.arrayContaining(['Villa (v3)', 3, 'm1', 'm0', 'removed wall']));
    expect(queue.add).toHaveBeenCalledWith('edit-ifc', expect.objectContaining({
      modelId: 'new-model', parentModelId: 'm1', sourceStorageKey: 'c1/p1/captures/villa.ifc', targetStorageKey: 'c1/p1/captures/Villa (v3).ifc',
      edits: [{ op: 'deleteElement', guid: G }],
    }), expect.anything());
  });

  it('refuses a model that is not ready', async () => {
    const { svc, queue } = setup({ id: 'm1', status: 'processing', storageKey: 'k' });
    await expect(svc.saveEditsAsNewVersion('c1', 'p1', 'm1', 'u1', [{ op: 'deleteElement', guid: G }])).rejects.toThrow(/still processing/);
    expect(queue.add).not.toHaveBeenCalled();
  });
});
