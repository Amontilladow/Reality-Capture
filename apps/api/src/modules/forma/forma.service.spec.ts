import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Readable } from 'stream';
import { FORMA_MANIFEST_KEY, FormaService, parseManifest } from './forma.service';
import type { StorageService } from '../storage/storage.service';

const manifest = {
  version: '0.9.0',
  releaseDate: '2027-01-01',
  fileName: 'FORMA_0.9.0.zip',
  key: 'releases/forma/FORMA_0.9.0.zip',
  sizeBytes: 5,
  sha256: 'a'.repeat(64),
  requirements: ['Python 3.11 or newer'],
  notice: 'Review build',
};

function service(over: Partial<Record<'download' | 'getObjectSize' | 'getStream', jest.Mock>> = {}) {
  const storage = {
    download: jest.fn().mockResolvedValue(Buffer.from(JSON.stringify(manifest))),
    getObjectSize: jest.fn().mockResolvedValue(5),
    getStream: jest.fn().mockResolvedValue(Readable.from(Buffer.from('hello'))),
    ...over,
  };
  return { storage, forma: new FormaService(storage as unknown as StorageService) };
}

describe('parseManifest', () => {
  it('accepts a complete manifest', () => expect(parseManifest(JSON.stringify(manifest))).toEqual(manifest));

  it.each([
    ['a key outside the release folder', { key: 'companies/x/secret.zip' }],
    ['a key that climbs out', { key: 'releases/forma/../x.zip' }],
    ['a file name that could break the header', { fileName: 'a"; x=.zip' }],
    ['a short checksum', { sha256: 'abc' }],
    ['a zero size', { sizeBytes: 0 }],
  ])('refuses %s', (_name, change) => {
    expect(parseManifest(JSON.stringify({ ...manifest, ...change }))).toBeNull();
  });

  it('refuses text that is not JSON', () => expect(parseManifest('<xml/>')).toBeNull());
});

describe('FormaService', () => {
  it('never sends the storage key to the browser', async () => {
    const { forma, storage } = service();
    expect(await forma.release()).not.toHaveProperty('key');
    expect(storage.download).toHaveBeenCalledWith(FORMA_MANIFEST_KEY);
  });

  it('reports no release when the manifest is absent, and refuses the download', async () => {
    const { forma } = service({ download: jest.fn().mockRejectedValue({ name: 'NoSuchKey' }) });
    await expect(forma.release()).resolves.toBeNull();
    await expect(forma.open()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not hide a storage outage as "not released"', async () => {
    const { forma } = service({ download: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) });
    await expect(forma.release()).rejects.toThrow('ECONNREFUSED');
  });

  it('refuses a download whose stored size differs from the manifest', async () => {
    const { forma, storage } = service({ getObjectSize: jest.fn().mockResolvedValue(4) });
    await expect(forma.open()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(storage.getStream).not.toHaveBeenCalled();
  });
});
