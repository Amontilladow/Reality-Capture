import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asPercent, contentTypeOf, DEFAULT_CONTENT_TYPE, presignedUpload, putToStorage } from './storage-upload';

vi.mock('axios', () => ({ default: { put: vi.fn().mockResolvedValue({}) } }));
const put = vi.mocked(axios.put);

afterEach(() => put.mockClear());

describe('contentTypeOf', () => {
  it('uses the file type when the browser gives one', () => {
    expect(contentTypeOf(new Blob(['x'], { type: 'image/jpeg' }))).toBe('image/jpeg');
  });
  it('falls back to generic binary when it does not', () => {
    expect(contentTypeOf(new Blob(['x']))).toBe(DEFAULT_CONTENT_TYPE);
  });
});

describe('putToStorage', () => {
  it('sends the body with its own type and no time limit by default', async () => {
    const body = new Blob(['x'], { type: 'application/pdf' });
    await putToStorage('https://s3/put', body);
    const [url, sent, config] = put.mock.calls[0];
    expect(url).toBe('https://s3/put');
    expect(sent).toBe(body);
    expect(config?.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(config).not.toHaveProperty('timeout');
    expect(config?.onUploadProgress).toBeUndefined();
  });

  it('uses the signed content type, the time limit and reports progress as a fraction', async () => {
    const onProgress = vi.fn();
    await putToStorage('u', new Blob(['x'], { type: 'image/png' }), { contentType: 'application/zip', timeoutMs: 5000, onProgress });
    const config = put.mock.calls[0][2]!;
    expect(config.headers).toEqual({ 'Content-Type': 'application/zip' });
    expect(config.timeout).toBe(5000);
    config.onUploadProgress!({ loaded: 25, total: 100 } as never);
    config.onUploadProgress!({ loaded: 25 } as never);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(0.25);
  });
});

describe('presignedUpload', () => {
  it('requests the URL, puts the body, then registers the storage key', async () => {
    const order: string[] = [];
    const requestUrl = vi.fn(async () => { order.push('request'); return { uploadUrl: 'u', storageKey: 'k1' }; });
    put.mockImplementationOnce(async () => { order.push('put'); return {}; });
    const register = vi.fn(async (key: string) => { order.push('register'); return { id: key }; });
    await expect(presignedUpload(new Blob(['x']), { requestUrl, register })).resolves.toEqual({ id: 'k1' });
    expect(order).toEqual(['request', 'put', 'register']);
  });

  it('does not register when the upload fails', async () => {
    put.mockRejectedValueOnce(new Error('network'));
    const register = vi.fn();
    await expect(presignedUpload(new Blob(['x']), { requestUrl: async () => ({ uploadUrl: 'u', storageKey: 'k' }), register })).rejects.toThrow('network');
    expect(register).not.toHaveBeenCalled();
  });
});

describe('asPercent', () => {
  it('turns a fraction into a whole percentage', () => {
    const cb = vi.fn();
    asPercent(cb)!(0.426);
    expect(cb).toHaveBeenCalledWith(43);
    expect(asPercent(undefined)).toBeUndefined();
  });
});
