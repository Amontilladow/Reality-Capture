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
