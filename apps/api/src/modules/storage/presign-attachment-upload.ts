import { BadRequestException } from '@nestjs/common';
import type { StorageService } from './storage.service';
import { fileExtensionOf } from '@engineeringos/types';

type StorageFolder = Parameters<StorageService['generateKey']>[2];

export interface AttachmentUploadRequest {
  companyId: string;
  projectId: string;
  folder: StorageFolder;
  filename: string;
  /** The size the client declares; checked here, and again on the real object by verifyUploadedSize(). */
  sizeBytes: number;
  allowedExtensions: ReadonlySet<string>;
  maxBytes: number;
}

const mb = (bytes: number) => bytes / 1024 / 1024;

/**
 * Step 1 of the presigned-PUT pattern every attachment uses (issues, RFIs,
 * QA/QC, snags, email): check the extension and the declared size, then hand
 * back a presigned PUT URL and the storage key. The client uploads straight to
 * storage; the API never sees the file bytes. Callers check project access
 * first, since the rule for that differs by module.
 */
export async function presignAttachmentUpload(
  storage: StorageService,
  { companyId, projectId, folder, filename, sizeBytes, allowedExtensions, maxBytes }: AttachmentUploadRequest,
): Promise<{ uploadUrl: string; storageKey: string }> {
  const ext = fileExtensionOf(filename);
  if (!allowedExtensions.has(ext)) {
    throw new BadRequestException(`File type ".${ext}" is not supported. Allowed: ${[...allowedExtensions].join(', ')}.`);
  }
  if (sizeBytes > maxBytes) {
    throw new BadRequestException(`File too large (${mb(sizeBytes).toFixed(1)} MB). Max: ${mb(maxBytes)} MB.`);
  }
  const storageKey = storage.generateKey(companyId, projectId, folder, filename);
  const { uploadUrl } = await storage.getUploadUrl(storageKey, 'application/octet-stream', sizeBytes);
  return { uploadUrl, storageKey };
}
