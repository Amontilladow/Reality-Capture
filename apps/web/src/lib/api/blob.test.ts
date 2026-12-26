import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { blobErrorMessage, saveBlob } from './blob';

function blobError(data: unknown, code?: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response = { data, status: 400, statusText: 'Bad Request', headers: {}, config };
  return new AxiosError('Request failed with status code 400', code, config, null, response as never);
}

describe('blobErrorMessage', () => {
  it("reads the API's message out of a Blob error body", async () => {
    const err = blobError(new Blob([JSON.stringify({ error: { message: 'File too large' } })], { type: 'application/json' }));
    expect(await blobErrorMessage(err, 'slow', 'failed')).toBe('File too large');
  });
  it('uses the timeout text for a timed-out request and the fallback when there is no message', async () => {
    expect(await blobErrorMessage(blobError(new Blob(['not json']), 'ECONNABORTED'), 'slow', 'failed')).toBe('slow');
    expect(await blobErrorMessage({}, 'slow', 'failed')).toBe('failed');
    expect(await blobErrorMessage(new Error('Network Error'), 'slow', 'failed')).toBe('Network Error');
  });
});

describe('saveBlob', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('clicks a download link and revokes its URL straight away by default, or after the delay', () => {
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    saveBlob(new Blob(['a']), 'a.pdf');
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:x');

    vi.useFakeTimers();
    revoke.mockClear();
    saveBlob(new Blob(['b']), 'b.pdf', 30_000);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });
});
