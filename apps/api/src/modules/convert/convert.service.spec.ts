import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CONVERT_MAX_UPLOAD_BYTES } from '@engineeringos/types';
import { ConvertService, extensionOf } from './convert.service';
import type { StorageService } from '../storage/storage.service';

const companyId = 'company-1';
const userId = 'user-1';
const key = 'company-1/tool-convert/user-1/abc.dwg';

function makeService(size: number | null = 1024) {
  const config = { get: jest.fn((k: string) => ({ 'app.aiServiceUrl': 'http://ai:8001', 'app.internalServiceSecret': 's3cret' } as Record<string, string>)[k]) };
  const storage = {
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://put', storageKey: 'ignored' }),
    getObjectSize: jest.fn().mockResolvedValue(size),
    download: jest.fn().mockResolvedValue(Buffer.from('DWG')),
    deleteIfExists: jest.fn().mockResolvedValue(undefined),
  };
  return { svc: new ConvertService(config as unknown as ConfigService, storage as unknown as StorageService), storage };
}

function mockFetch(response: Response) {
  return jest.spyOn(global, 'fetch').mockResolvedValue(response);
}

afterEach(() => jest.restoreAllMocks());

describe('extensionOf', () => {
  it('reads a plain extension and refuses odd ones', () => {
    expect(extensionOf('مخطط الطابق.DWG')).toBe('dwg');
    expect(extensionOf('C:\\plans\\a.pdf')).toBe('pdf');
    expect(extensionOf('noext')).toBeNull();
    expect(extensionOf('a.p/../x')).toBeNull();
    expect(extensionOf('a.tar gz')).toBeNull();
  });
});

describe('ConvertService', () => {
  it('issues upload keys under the user\'s own converter folder', async () => {
    const { svc, storage } = makeService();
    const res = await svc.getUploadUrl(companyId, userId, 'plan.DWG', 2048);
    expect(res.storageKey).toMatch(/^company-1\/tool-convert\/user-1\/[0-9a-f-]+\.dwg$/);
    expect(storage.getUploadUrl).toHaveBeenCalledWith(res.storageKey, 'application/octet-stream', CONVERT_MAX_UPLOAD_BYTES);
  });

  it('refuses files with no extension or over the size limit before an upload', async () => {
    const { svc } = makeService();
    await expect(svc.getUploadUrl(companyId, userId, 'README')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.getUploadUrl(companyId, userId, 'big.pdf', CONVERT_MAX_UPLOAD_BYTES + 1)).rejects.toThrow(/20 MB limit/);
  });

  it('refuses a storage key that was not issued to this user', async () => {
    const { svc, storage } = makeService();
    const fetchSpy = mockFetch(new Response('x'));
    await expect(svc.convert(companyId, userId, { storageKey: 'company-1/tool-convert/user-2/a.dwg', filename: 'a.dwg', target: 'pdf' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.convert(companyId, userId, { storageKey: 'company-1/tool-convert/user-1/../user-2/a.dwg', filename: 'a.dwg', target: 'pdf' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(storage.download).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('converts through the AI service and always deletes the original', async () => {
    const { svc, storage } = makeService();
    const fetchSpy = mockFetch(new Response(Buffer.from('%PDF'), {
      status: 200,
      headers: { 'content-type': 'application/pdf', 'x-convert-filename': encodeURIComponent('مخطط.pdf'), 'x-convert-files': '1' },
    }));
    const out = await svc.convert(companyId, userId, { storageKey: key, filename: 'مخطط.dwg', target: 'pdf' });
    expect(out).toMatchObject({ filename: 'مخطط.pdf', contentType: 'application/pdf', files: 1 });
    expect(out.body.toString()).toBe('%PDF');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://ai:8001/convert/run');
    expect((init as RequestInit).headers).toEqual({ 'X-Internal-Service-Secret': 's3cret' });
    const form = (init as RequestInit).body as FormData;
    expect(form.get('target')).toBe('pdf');
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
  });

  it('passes the converter\'s own message on and still deletes the original', async () => {
    const { svc, storage } = makeService();
    mockFetch(new Response(JSON.stringify({ detail: 'DWG files cannot be converted to MP4 on this server.' }), { status: 422 }));
    const err = await svc.convert(companyId, userId, { storageKey: key, filename: 'a.dwg', target: 'mp4' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(422);
    expect((err as HttpException).message).toBe('DWG files cannot be converted to MP4 on this server.');
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
  });

  it('refuses an upload that turned out larger than the limit', async () => {
    const { svc, storage } = makeService(CONVERT_MAX_UPLOAD_BYTES + 10);
    await expect(svc.convert(companyId, userId, { storageKey: key, filename: 'a.dwg', target: 'pdf' })).rejects.toThrow(/20 MB limit/);
    expect(storage.download).not.toHaveBeenCalled();
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
  });

  it('says plainly when the AI service cannot be reached', async () => {
    const { svc } = makeService();
    jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(svc.listFormats()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('caches the format list only once the converter is installed', async () => {
    const { svc } = makeService();
    const fetchSpy = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ available: false, formats: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ available: true, formats: [{ id: 'pdf', name: 'PDF', category: 'pdf', extensions: ['pdf'] }] })));
    expect((await svc.listFormats()).available).toBe(false);
    expect((await svc.listFormats()).available).toBe(true);
    expect((await svc.listFormats()).available).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('refuses a malformed format id without calling the service', async () => {
    const { svc } = makeService();
    const fetchSpy = mockFetch(new Response('{}'));
    await expect(svc.getTargets('../etc')).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
