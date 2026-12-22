import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPost } from './client';
import * as qaqc from './qaqc-records.api';

const get = vi.mocked(apiGet);
const post = vi.mocked(apiPost);
const del = vi.mocked(apiDelete);
const getMeta = vi.mocked(apiGetWithMeta);

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue('get-result');
  post.mockResolvedValue('post-result');
  del.mockResolvedValue('del-result');
  getMeta.mockResolvedValue({ data: [], meta: undefined });
});

describe('qaqc-records.api', () => {
  it('lists records with filters as params', async () => {
    const filters = { recordType: 'ncr', status: 'open' } as unknown as qaqc.QaqcFilters;
    await qaqc.listQaqcRecords('p1', filters);
    expect(getMeta).toHaveBeenCalledWith('/projects/p1/qaqc', { params: filters });
  });

  it.each([
    ['getQaqcSummary', () => qaqc.getQaqcSummary('p1'), '/projects/p1/qaqc/summary'],
    ['getQaqcRecord', () => qaqc.getQaqcRecord('p1', 'q1'), '/projects/p1/qaqc/q1'],
    ['getQaqcAttachments', () => qaqc.getQaqcAttachments('p1', 'q1'), '/projects/p1/qaqc/q1/attachments'],
    ['getQaqcCaptures', () => qaqc.getQaqcCaptures('p1', 'q1'), '/projects/p1/qaqc/q1/captures'],
  ])('%s GETs the right endpoint', async (_n, call, url) => {
    await expect(call()).resolves.toBe('get-result');
    expect(get).toHaveBeenCalledWith(url);
  });

  it('creates, responds to and confirms a record', async () => {
    const payload = { recordType: 'ncr', title: 'Honeycombing' } as unknown as qaqc.CreateQaqcPayload;
    await qaqc.createQaqcRecord('p1', payload);
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc', payload);
    await qaqc.respondToQaqcRecord('p1', 'q1', 'Repaired');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/respond', { response: 'Repaired' });
    await qaqc.confirmQaqcRecord('p1', 'q1', 'rejected', 'Still visible');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/confirm', { decision: 'rejected', comment: 'Still visible' });
    await qaqc.confirmQaqcRecord('p1', 'q1', 'confirmed');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/confirm', { decision: 'confirmed', comment: undefined });
  });

  it('deletes records and attachments', async () => {
    await qaqc.deleteQaqcRecord('p1', 'q1');
    expect(del).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1');
    await qaqc.deleteQaqcAttachment('p1', 'q1', 'a1');
    expect(del).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/attachments/a1');
    await qaqc.bulkDeleteQaqcRecords('p1', ['q1', 'q2']);
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/bulk-delete', { ids: ['q1', 'q2'] });
  });

  it('links a capture as an issue photo by default', async () => {
    await qaqc.linkQaqcCapture('p1', 'q1', 'c1');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/captures', { captureId: 'c1', kind: 'issue', caption: undefined });
    await qaqc.linkQaqcCapture('p1', 'q1', 'c2', 'response', 'After repair');
    expect(post).toHaveBeenLastCalledWith('/projects/p1/qaqc/q1/captures', { captureId: 'c2', kind: 'response', caption: 'After repair' });
  });

  it('uploads an attachment through a presigned URL and registers it with its size and extra fields', async () => {
    post
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'qaqc/k1' })
      .mockResolvedValueOnce({ id: 'att1' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const file = new File(['12345'], 'photo.jpg', { type: 'image/jpeg' });

    const result = await qaqc.uploadQaqcAttachment('p1', 'q1', file, { kind: 'response' } as never);

    expect(result).toEqual({ id: 'att1' });
    expect(post).toHaveBeenNthCalledWith(1, '/projects/p1/qaqc/q1/attachments/upload-url', { filename: 'photo.jpg', sizeBytes: 5 });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'image/jpeg' } }));
    expect(post).toHaveBeenNthCalledWith(2, '/projects/p1/qaqc/q1/attachments', { storageKey: 'qaqc/k1', filename: 'photo.jpg', sizeBytes: 5, kind: 'response' });
  });

  it('does not register an attachment when the storage upload fails', async () => {
    post.mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'qaqc/k1' });
    vi.mocked(axios.put).mockRejectedValueOnce(new Error('network'));
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    await expect(qaqc.uploadQaqcAttachment('p1', 'q1', file)).rejects.toThrow('network');
    expect(post).toHaveBeenCalledTimes(1);
  });
});
