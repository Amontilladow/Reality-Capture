import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./captures.api', () => ({ listCaptures: vi.fn() }));

import { listCaptures } from './captures.api';
import { listAllProjectCaptures } from './buildlens.api';

const list = vi.mocked(listCaptures);

beforeEach(() => vi.clearAllMocks());

describe('listAllProjectCaptures', () => {
  it('returns a single page without further requests', async () => {
    list.mockResolvedValueOnce({ data: [{ id: 'c1' }], meta: { totalPages: 1 } } as never);
    await expect(listAllProjectCaptures('p1', '360')).resolves.toEqual([{ id: 'c1' }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('p1', { captureType: '360', perPage: 100, page: 1, origin: 'site' });
  });

  it('walks every page in order and concatenates the rows', async () => {
    list
      .mockResolvedValueOnce({ data: [{ id: 'a' }], meta: { totalPages: 3 } } as never)
      .mockResolvedValueOnce({ data: [{ id: 'b' }], meta: { totalPages: 3 } } as never)
      .mockResolvedValueOnce({ data: [{ id: 'c' }, { id: 'd' }], meta: { totalPages: 3 } } as never);
    const all = await listAllProjectCaptures('p1');
    expect(all.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(list).toHaveBeenNthCalledWith(2, 'p1', { captureType: undefined, perPage: 100, page: 2, origin: 'site' });
    expect(list).toHaveBeenNthCalledWith(3, 'p1', { captureType: undefined, perPage: 100, page: 3, origin: 'site' });
  });

  it('treats missing meta as one page', async () => {
    list.mockResolvedValueOnce({ data: [{ id: 'x' }] } as never);
    await expect(listAllProjectCaptures('p1')).resolves.toHaveLength(1);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
