import type { Logger } from '@nestjs/common';

/**
 * Best-effort removal of stored objects after their rows are gone. Runs in the
 * background; each failed delete is logged rather than swallowed, so orphaned
 * objects can be traced. Promise.allSettled never rejects, so the per-key
 * outcomes are the only place a failure shows up.
 */
export function deleteInBackground(
  keys: readonly string[],
  remove: (key: string) => Promise<unknown>,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  return Promise.allSettled(keys.map(k => remove(k))).then(results => {
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        const reason = r.reason instanceof Error ? r.reason.message : String(r.reason);
        logger.warn(`Storage cleanup failed for ${keys[i]}: ${reason}`);
      }
    });
  });
}
