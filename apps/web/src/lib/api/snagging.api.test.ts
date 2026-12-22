import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn(),
}));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPatch, apiPost } from './client';
import * as snag from './snagging.api';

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

describe('snagging.api', () => {
  it('lists snags with filters and reads summary, item and activity', async () => {
    const filters = { status: 'open', page: 1 } as unknown as snag.SnagFilters;
    await snag.listSnagItems('p1', filters);
    expect(getMeta).toHaveBeenCalledWith('/projects/p1/snag-items', { params: filters });
    await snag.getSnagSummary('p1');
    expect(get).toHaveBeenLastCalledWith('/projects/p1/snag-items/summary');
    await expect(snag.getSnagItem('p1', 's1')).resolves.toBe('get-result');
    expect(get).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1');
    await snag.getSnagActivities('p1', 's1');
    expect(get).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1/activities');
  });

  it('creates, updates and deletes snags', async () => {
    const payload = { title: 'Chipped tile' } as unknown as snag.CreateSnagPayload;
    await snag.createSnagItem('p1', payload);
    expect(post).toHaveBeenLastCalledWith('/projects/p1/snag-items', payload);
    await expect(snag.updateSnagItem('p1', 's1', { status: 'fixed' } as never)).resolves.toBe('patch-result');
    expect(patch).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1', { status: 'fixed' });
    await snag.deleteSnagItem('p1', 's1');
    expect(del).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1');
    await snag.bulkDeleteSnagItems('p1', ['s1', 's2']);
    expect(post).toHaveBeenLastCalledWith('/projects/p1/snag-items/bulk-delete', { ids: ['s1', 's2'] });
  });

  it('verifies, forwards and force-sets status', async () => {
    await snag.verifySnagItem('p1', 's1');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1/verify', {});
    await snag.forwardSnag('p1', 's1', { toUserId: 'u2', comment: 'Please fix' });
    expect(post).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1/forward', { toUserId: 'u2', comment: 'Please fix' });
    await snag.forceSnagStatus('p1', 's1', 'void');
    expect(patch).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1/force-status', { status: 'void' });
  });

  it('adds a comment as a comment activity', async () => {
    await snag.addSnagComment('p1', 's1', 'Looks good');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/snag-items/s1/activities', { activityType: 'comment', content: 'Looks good' });
  });

  it('uploads an attachment with its comment after the storage PUT', async () => {
    post
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'snags/k1' })
      .mockResolvedValueOnce({ id: 'act1' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const file = new File(['abc'], 'snag.png', { type: 'image/png' });

    await expect(snag.uploadSnagAttachment('p1', 's1', file, 'Before')).resolves.toEqual({ id: 'act1' });

    expect(post).toHaveBeenNthCalledWith(1, '/projects/p1/snag-items/s1/attachments/upload-url', { filename: 'snag.png', sizeBytes: 3 });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'image/png' } }));
    expect(post).toHaveBeenNthCalledWith(2, '/projects/p1/snag-items/s1/attachments', { storageKey: 'snags/k1', filename: 'snag.png', sizeBytes: 3, comment: 'Before' });
  });
});
