import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn(),
}));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPatch, apiPost } from './client';
import * as cap from './captures.api';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGetWithMeta).mockResolvedValue({ data: [], meta: undefined });
});
afterEach(() => vi.useRealTimers());

describe('captures.api', () => {
  it('lists captures with query params and reads one capture and viewer data', async () => {
    await cap.listCaptures('p1', { page: 1, captureType: 'photo_360' } as never);
    expect(apiGetWithMeta).toHaveBeenCalledWith('/projects/p1/captures', { params: { page: 1, captureType: 'photo_360' } });
    await cap.getCapture('p1', 'c1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/captures/c1');
    await cap.getViewerData('p1', 'loc1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/captures/viewer/loc1');
  });

  it('updates, deletes and bulk-deletes captures', async () => {
    await cap.updateCapture('p1', 'c1', { title: 'Lobby' });
    expect(apiPatch).toHaveBeenLastCalledWith('/projects/p1/captures/c1', { title: 'Lobby' });
    await cap.deleteCapture('p1', 'c1');
    expect(apiDelete).toHaveBeenLastCalledWith('/projects/p1/captures/c1');
    await cap.bulkDeleteCaptures('p1', ['c1', 'c2']);
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/captures/bulk-delete', { ids: ['c1', 'c2'] });
  });

  it('creates, updates and deletes hotspots', async () => {
    await cap.createHotspot('p1', 'c1', { yawDeg: 90, pitchDeg: -10 });
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/captures/c1/hotspots', { yawDeg: 90, pitchDeg: -10 });
    await cap.updateHotspot('p1', 'c1', 'h1', { yawDeg: 45 } as never);
    expect(apiPatch).toHaveBeenLastCalledWith('/projects/p1/captures/c1/hotspots/h1', { yawDeg: 45 });
    await cap.deleteHotspot('p1', 'c1', 'h1');
    expect(apiDelete).toHaveBeenLastCalledWith('/projects/p1/captures/c1/hotspots/h1');
  });

  it('uploads a capture: requests a URL, PUTs to storage, then registers it with the metadata', async () => {
    vi.mocked(apiPost)
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'caps/k1' })
      .mockResolvedValueOnce({ id: 'c9' });
    vi.mocked(axios.put).mockImplementation(async (_u, _b, config) => {
      config?.onUploadProgress?.({ loaded: 3, total: 4 } as never);
      return {} as never;
    });
    const onProgress = vi.fn();
    const file = new File(['abcd'], 'pano.jpg', { type: 'image/jpeg' });

    const result = await cap.uploadCapture('p1', file, {
      captureType: 'photo_360', capturedAt: '2026-12-20T08:00:00Z', locationId: 'loc1', phase: 'structure', title: 'Lobby', description: 'East side',
    } as never, onProgress);

    expect(result).toEqual({ id: 'c9' });
    expect(apiPost).toHaveBeenNthCalledWith(1, '/projects/p1/captures/upload-url', {
      filename: 'pano.jpg', mimeType: 'image/jpeg', sizeBytes: 4, captureType: 'photo_360', locationId: 'loc1',
    });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'image/jpeg' } }));
    expect(onProgress).toHaveBeenCalledWith(75);
    expect(apiPost).toHaveBeenNthCalledWith(2, '/projects/p1/captures', {
      storageKey: 'caps/k1', originalSizeBytes: 4, originalMimeType: 'image/jpeg', captureType: 'photo_360',
      capturedAt: '2026-12-20T08:00:00Z', locationId: 'loc1', phase: 'structure', title: 'Lobby', description: 'East side',
    });
  });

  it('stamps the capture time as now when none is given', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T06:30:00Z'));
    vi.mocked(apiPost)
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'caps/k2' })
      .mockResolvedValueOnce({ id: 'c10' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    await cap.uploadCapture('p1', new File(['x'], 'a.jpg', { type: 'image/jpeg' }), { captureType: 'photo' } as never);
    expect(vi.mocked(apiPost).mock.calls[1][1]).toMatchObject({ capturedAt: '2026-12-22T06:30:00.000Z', storageKey: 'caps/k2' });
  });

  it('does not register the capture if the storage PUT fails', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'caps/k3' });
    vi.mocked(axios.put).mockRejectedValueOnce(new Error('timeout'));
    await expect(cap.uploadCapture('p1', new File(['x'], 'a.jpg'), { captureType: 'photo' } as never)).rejects.toThrow('timeout');
    expect(apiPost).toHaveBeenCalledTimes(1);
  });
});
