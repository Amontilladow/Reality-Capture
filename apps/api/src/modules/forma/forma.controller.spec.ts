import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Readable } from 'stream';
import { createHash } from 'crypto';
import { FormaController } from './forma.controller';
import { FormaService } from './forma.service';
import { StorageService } from '../storage/storage.service';
import { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';

const bytes = Buffer.from('PK\u0003\u0004 not a real zip, only bytes to carry');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const manifest = {
  version: '0.9.0', releaseDate: '2027-01-01', fileName: 'FORMA_by_M4OS_0.9.0.zip', key: 'releases/forma/FORMA_by_M4OS_0.9.0.zip',
  sizeBytes: bytes.length, sha256, requirements: ['Python 3.11 or newer'], notice: 'Review build',
};

describe('GET /products/forma', () => {
  let app: INestApplication;
  let url: string;
  let isOwner = true;

  beforeAll(async () => {
    const storage = {
      download: async () => Buffer.from(JSON.stringify(manifest)),
      getObjectSize: async () => bytes.length,
      getStream: async () => Readable.from(bytes),
    };
    const module = await Test.createTestingModule({
      controllers: [FormaController],
      providers: [
        FormaService,
        { provide: StorageService, useValue: storage },
        { provide: PlatformOwnerService, useValue: { isPlatformOwner: async () => isOwner } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = `${await app.getUrl()}/products/forma`;
  });
  afterAll(() => app.close());

  it('is hidden from everyone but the platform owner', async () => {
    isOwner = false;
    expect((await fetch(`${url}/release`)).status).toBe(404);
    expect((await fetch(`${url}/download`)).status).toBe(404);
    isOwner = true;
  });

  it('hides the document routes from everyone but the platform owner', async () => {
    isOwner = false;
    expect((await fetch(`${url}/files/url?key=a&name=b`)).status).toBe(404);
    expect((await fetch(`${url}/files`, { method: 'POST' })).status).toBe(404);
    isOwner = true;
  });

  it('serves the release facts', async () => {
    const res = await fetch(`${url}/release`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toMatchObject({ version: '0.9.0', sha256, sizeBytes: bytes.length });
  });

  it('downloads the exact bytes as a named zip attachment with its length and checksum', async () => {
    const res = await fetch(`${url}/download`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="FORMA_by_M4OS_0.9.0.zip"');
    expect(res.headers.get('content-length')).toBe(String(bytes.length));
    expect(res.headers.get('x-checksum-sha256')).toBe(sha256);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex')).toBe(sha256);
  });
});

describe('FORMA supporting documents', () => {
  const u = { companyId: 'c1' } as never;
  const storage = {
    generateKey: jest.fn((company: string) => `${company}/documents/forma/x.pdf`),
    getUploadUrl: jest.fn(async (key: string) => ({ uploadUrl: 'put', storageKey: key })),
    getDownloadUrl: jest.fn(async () => 'download'),
    getReadUrl: jest.fn(async () => 'picture'),
    getObjectSize: jest.fn(async () => 100),
    deleteIfExists: jest.fn(),
  };
  const ctrl = new FormaController({} as FormaService, storage as unknown as StorageService);

  it('takes only document types up to 10 MB', async () => {
    await expect(ctrl.uploadUrl(u, { filename: 'a.exe', sizeBytes: 10 })).rejects.toThrow('PDF');
    await expect(ctrl.uploadUrl(u, { filename: 'a.pdf', sizeBytes: 11 * 1024 * 1024 })).rejects.toThrow('10 MB');
    expect(((await ctrl.uploadUrl(u, { filename: 'a.pdf', sizeBytes: 10 })) as { data: { storageKey: string } }).data.storageKey).toBe('c1/documents/forma/x.pdf');
  });

  it('shows a picture in place and downloads anything else', async () => {
    const urlOf = async (key: string) => ((await ctrl.fileUrl(u, key, 'x')) as { data: { url: string } }).data.url;
    expect(await urlOf('c1/documents/forma/x.png')).toBe('picture');
    expect(await urlOf('c1/documents/forma/x.pdf')).toBe('download');
    storage.getDownloadUrl.mockClear();
  });

  it('refuses a repeated query parameter', async () => {
    await expect(ctrl.fileUrl(u, ['c1/documents/forma/x.pdf'] as never, 'x')).rejects.toThrow('Invalid');
    await expect(ctrl.fileUrl(u, 'c1/documents/forma/x.pdf', ['a', 'b'] as never)).rejects.toThrow('Invalid');
  });

  it('refuses a key from another company or another area', async () => {
    for (const key of ['c2/documents/forma/x.pdf', 'c1/documents/other-project/x.pdf', 'c1/avatars/forma/x.pdf']) {
      await expect(ctrl.fileUrl(u, key, 'x')).rejects.toThrow();
      await expect(ctrl.saveFile(u, { storageKey: key })).rejects.toThrow();
    }
    expect(storage.getDownloadUrl).not.toHaveBeenCalled();
  });
});
