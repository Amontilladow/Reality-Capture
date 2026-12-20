import { BadRequestException } from '@nestjs/common';
import type { StorageService } from './storage.service';

export interface UploadSizeWording {
  /** What the user uploaded: "file", "image", "screenshot". */
  noun: string;
  /** Completes "Complete the upload before ...", e.g. "adding the attachment". */
  before: string;
  /** Completes "the N MB limit for ...", e.g. "an attachment"; omit for a bare "limit". */
  limitFor?: string;
}

const mb = (bytes: number) => bytes / 1024 / 1024;

/**
 * Checks a direct-to-storage upload against the size the client could not be
 * trusted to report. Throws 400 when the object is missing; when it is over
 * maxBytes, deletes it first (it is the caller's own unregistered upload) and
 * then throws 400. Returns the real size for the caller to record.
 */
export async function verifyUploadedSize(
  storage: Pick<StorageService, 'getObjectSize' | 'deleteIfExists'>,
  key: string,
  maxBytes: number,
  wording: UploadSizeWording,
): Promise<number> {
  const size = await storage.getObjectSize(key);
  if (size === null) {
    throw new BadRequestException(`Uploaded ${wording.noun} not found in storage. Complete the upload before ${wording.before}.`);
  }
  if (size > maxBytes) {
    await storage.deleteIfExists(key);
    const limit = wording.limitFor ? `limit for ${wording.limitFor}` : 'limit';
    throw new BadRequestException(
      `Uploaded ${wording.noun} (${mb(size).toFixed(1)} MB) exceeds the ${mb(maxBytes)} MB ${limit}. The upload has been rejected and removed.`,
    );
  }
  return size;
}
