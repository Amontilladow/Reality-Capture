import { BadRequestException } from '@nestjs/common';
import { presignAttachmentUpload } from './presign-attachment-upload';
import type { StorageService } from './storage.service';

describe('presignAttachmentUpload', () => {
  const storage = {
    generateKey: jest.fn((c: string, p: string, folder: string, name: string) => `${c}/${folder}/${p}/key.${name.split('.').pop()}`),
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://upload.example/put' }),
  };
  const base = { companyId: 'c1', projectId: 'p1', folder: 'issues' as const, allowedExtensions: new Set(['pdf', 'jpg']), maxBytes: 10 * 1024 * 1024 };

  beforeEach(() => jest.clearAllMocks());

  it('returns a presigned URL and the storage key for an allowed file', async () => {
    const r = await presignAttachmentUpload(storage as unknown as StorageService, { ...base, filename: 'Report.PDF', sizeBytes: 1024 });
    expect(r).toEqual({ uploadUrl: 'https://upload.example/put', storageKey: 'c1/issues/p1/key.PDF' });
    expect(storage.getUploadUrl).toHaveBeenCalledWith('c1/issues/p1/key.PDF', 'application/octet-stream', 1024);
  });

  it('refuses an extension that is not allowed, naming the allowed ones', async () => {
    await expect(presignAttachmentUpload(storage as unknown as StorageService, { ...base, filename: 'run.exe', sizeBytes: 10 }))
      .rejects.toThrow(new BadRequestException('File type ".exe" is not supported. Allowed: pdf, jpg.'));
    expect(storage.getUploadUrl).not.toHaveBeenCalled();
  });

  it('refuses a declared size over the limit', async () => {
    await expect(presignAttachmentUpload(storage as unknown as StorageService, { ...base, filename: 'big.pdf', sizeBytes: 12 * 1024 * 1024 }))
      .rejects.toThrow('File too large (12.0 MB). Max: 10 MB.');
    expect(storage.getUploadUrl).not.toHaveBeenCalled();
  });
});
