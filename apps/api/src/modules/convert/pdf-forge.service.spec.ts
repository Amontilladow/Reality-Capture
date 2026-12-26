import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PDF_FORGE_MAX_UPLOAD_BYTES } from '@engineeringos/types';
import { PdfForgeService, pdfForgeKeyPrefix } from './pdf-forge.service';
import type { StorageService } from '../storage/storage.service';

const companyId = 'company-1';
const userId = 'user-1';
const key = (name: string) => `company-1/tool-pdf/user-1/${name}`;

function makeService(size: number | null = 1024) {
  const config = { get: jest.fn((k: string) => ({ 'app.aiServiceUrl': 'http://ai:8001', 'app.internalServiceSecret': 's3cret' } as Record<string, string>)[k]) };
  const storage = {
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://put', storageKey: 'ignored' }),
    getObjectSize: jest.fn().mockResolvedValue(size),
    download: jest.fn().mockResolvedValue(Buffer.from('%PDF')),
    deleteIfExists: jest.fn().mockResolvedValue(undefined),
  };
  return { svc: new PdfForgeService(config as unknown as ConfigService, storage as unknown as StorageService), storage };
}

const mockFetch = (response: Response) => jest.spyOn(global, 'fetch').mockResolvedValue(response);

afterEach(() => jest.restoreAllMocks());

describe('PdfForgeService', () => {
  it('issues upload keys under the user\'s own PDF Forge folder, for the file types it reads', async () => {
    const { svc, storage } = makeService();
    const res = await svc.getUploadUrl(companyId, userId, 'Shop drawing.PDF', 2048);
    expect(res.storageKey).toMatch(/^company-1\/tool-pdf\/user-1\/[0-9a-f-]+\.pdf$/);
    expect(storage.getUploadUrl).toHaveBeenCalledWith(res.storageKey, 'application/octet-stream', PDF_FORGE_MAX_UPLOAD_BYTES);
    await expect(svc.getUploadUrl(companyId, userId, 'model.dwg')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.getUploadUrl(companyId, userId, 'big.pdf', PDF_FORGE_MAX_UPLOAD_BYTES + 1)).rejects.toThrow(/25 MB limit/);
    expect(pdfForgeKeyPrefix('c', 'u')).toBe('c/tool-pdf/u/');
  });

  it('refuses a storage key that was not issued to this user, before touching storage', async () => {
    const { svc, storage } = makeService();
    const fetchSpy = mockFetch(new Response('x'));
    for (const storageKey of ['company-1/tool-pdf/user-2/a.pdf', 'company-1/tool-convert/user-1/a.pdf', 'company-1/tool-pdf/user-1/../user-2/a.pdf']) {
      await expect(svc.run(companyId, userId, { op: 'rotate', inputs: [{ storageKey: key('a.pdf'), filename: 'a.pdf' }, { storageKey, filename: 'b.pdf' }] }))
        .rejects.toBeInstanceOf(BadRequestException);
    }
    expect(storage.download).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends the PDF and the added files to the AI service with the secret, returns the result and deletes every upload', async () => {
    const { svc, storage } = makeService();
    const fetchSpy = mockFetch(new Response('%PDF-new', {
      headers: { 'content-type': 'application/pdf', 'x-pdf-filename': encodeURIComponent('مخطط-joined.pdf'), 'x-pdf-files': '1' },
    }));
    const out = await svc.run(companyId, userId, {
      op: 'merge', options: {}, inputs: [{ storageKey: key('a.pdf'), filename: 'مخطط.pdf' }, { storageKey: key('b.pdf'), filename: 'b.pdf' }],
    });
    expect(out.body.toString()).toBe('%PDF-new');
    expect(out.filename).toBe('مخطط-joined.pdf');
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://ai:8001/pdf/run');
    expect((init.headers as Record<string, string>)['X-Internal-Service-Secret']).toBe('s3cret');
    const form = init.body as FormData;
    expect(form.get('op')).toBe('merge');
    expect((form.get('file') as File).name).toBe('مخطط.pdf');
    expect(form.getAll('extra')).toHaveLength(1);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key('a.pdf'));
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key('b.pdf'));
  });

  it('counts every file of a run against the size limit and still deletes the uploads', async () => {
    const { svc, storage } = makeService(PDF_FORGE_MAX_UPLOAD_BYTES / 2 + 1);
    const fetchSpy = mockFetch(new Response('x'));
    await expect(svc.run(companyId, userId, {
      op: 'merge', inputs: [{ storageKey: key('a.pdf'), filename: 'a.pdf' }, { storageKey: key('b.pdf'), filename: 'b.pdf' }],
    })).rejects.toThrow(/25 MB limit/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(storage.deleteIfExists).toHaveBeenCalledTimes(2);
  });

  it('passes the program\'s own message on for a file it cannot work with', async () => {
    const { svc } = makeService();
    mockFetch(new Response(JSON.stringify({ detail: 'The password is not right for this PDF.' }), { status: 422 }));
    const err = await svc.run(companyId, userId, { op: 'unlock', options: { password: 'x' }, inputs: [{ storageKey: key('a.pdf'), filename: 'a.pdf' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(422);
    expect((err as HttpException).message).toBe('The password is not right for this PDF.');
  });

  it('reports an unreachable service plainly, and an old service without PDF Forge as not installed', async () => {
    const { svc } = makeService();
    jest.spyOn(global, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(svc.getStatus()).rejects.toBeInstanceOf(ServiceUnavailableException);
    mockFetch(new Response('Not Found', { status: 404 }));
    await expect(svc.getStatus()).resolves.toEqual({ available: false, operations: [] });
  });
});
