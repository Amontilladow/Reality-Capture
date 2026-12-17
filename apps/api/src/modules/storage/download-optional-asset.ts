import type { Logger } from '@nestjs/common';
import type { StorageService } from './storage.service';
import { errorMessage } from '../../common/exceptions/error-message';

/**
 * Loads an optional asset for a generated document (logo, stamp, photo). A
 * failure leaves the asset out so the document is still produced, but it is
 * logged with the key and cause: a storage outage or a missing object must not
 * pass silently as "no logo configured".
 */
export async function downloadOptionalAsset(
  storage: Pick<StorageService, 'download'>,
  key: string,
  logger: Pick<Logger, 'warn'>,
  transform?: (raw: Buffer) => Promise<Buffer>,
): Promise<Buffer | undefined> {
  try {
    const raw = await storage.download(key);
    return transform ? await transform(raw) : raw;
  } catch (err) {
    logger.warn(`Document asset ${key} left out: ${errorMessage(err)}`);
    return undefined;
  }
}
