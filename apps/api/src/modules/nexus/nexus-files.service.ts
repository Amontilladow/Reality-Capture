import { BadRequestException, Injectable } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';

export const NEXUS_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** The original schedule and BOQ files: uploaded straight to storage, read back once, and kept. */
@Injectable()
export class NexusFilesService {
  constructor(private readonly storage: StorageService) {}

  uploadUrl(companyId: string, projectId: string, fileName: string) {
    if (!/\.(xer|xml|xlsx)$/i.test(fileName)) throw new BadRequestException('Upload a .xer, .xml or .xlsx file.');
    return this.storage.getUploadUrl(this.storage.generateKey(companyId, projectId, 'nexus', fileName), 'application/octet-stream');
  }

  async read(companyId: string, projectId: string, storageKey: string): Promise<Buffer> {
    assertStorageKeyOwnedBy(storageKey, companyId, projectId, ['nexus']);
    await verifyUploadedSize(this.storage, storageKey, NEXUS_FILE_MAX_BYTES, { noun: 'file', before: 'importing it', limitFor: 'a NEXUS import' });
    return this.storage.download(storageKey);
  }
}
