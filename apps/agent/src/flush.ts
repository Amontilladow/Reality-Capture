import { readQueue, removeFromQueue } from './queue.js';
import type { IngestActivityItem } from './types.js';
import type { IngestResult } from './api-client.js';

// Flushes run one at a time per queue file: an overlapping call (a slow
// ingest outlasting the timer, or the shutdown flush during a tick) waits
// for the one in flight, then reads the queue afresh. Without this, both
// calls would read the same head and each remove it, dropping unsent items.
const inFlight = new Map<string, Promise<unknown>>();

// Sends up to 500 queued items (the ingestion DTO's own batch cap) and
// only removes them from the queue after a confirmed successful response.
// If `ingest` throws (network error, 5xx, etc.), execution stops before
// removeFromQueue runs; the queue is untouched and the same items are
// retried on the next flush cycle. Returns null when there was nothing to
// flush, so the caller can skip logging a no-op cycle.
export function flushQueue(
  queuePath: string,
  ingest: (items: IngestActivityItem[]) => Promise<IngestResult>,
): Promise<IngestResult | null> {
  const previous = inFlight.get(queuePath) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => flushOnce(queuePath, ingest));
  inFlight.set(queuePath, run);
  void run.catch(() => undefined).finally(() => {
    if (inFlight.get(queuePath) === run) inFlight.delete(queuePath);
  });
  return run;
}

async function flushOnce(
  queuePath: string,
  ingest: (items: IngestActivityItem[]) => Promise<IngestResult>,
): Promise<IngestResult | null> {
  const items = readQueue(queuePath).slice(0, 500);
  if (items.length === 0) return null;

  const result = await ingest(items);
  removeFromQueue(queuePath, items.length);
  return result;
}
