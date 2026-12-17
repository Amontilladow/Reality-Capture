// The AI reading service is a separate process that restarts on every deploy and can be killed
// when it runs out of memory. A call made in that window fails with a connection error, and the
// drawing used to be saved with nothing read (no revision). These helpers retry only that kind of
// failure -- never a real answer such as a 4xx -- after a short wait.

// Waits between attempts: 3s, 8s, 20s, 40s (about 70s in total, longer than a service restart).
export const AI_RETRY_DELAYS_MS: readonly number[] = [3_000, 8_000, 20_000, 40_000];

const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH']);
const TRANSIENT_MESSAGE = /econnrefused|econnreset|socket hang up|etimedout|timeout of \d+ms exceeded|eai_again|network error/i;
const TRANSIENT_STATUS = new Set([502, 503, 504]);

export function isTransientAiError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; response?: { status?: unknown } };
  if (typeof e.code === 'string' && TRANSIENT_CODES.has(e.code)) return true;
  if (typeof e.response?.status === 'number' && TRANSIENT_STATUS.has(e.response.status)) return true;
  return typeof e.message === 'string' && TRANSIENT_MESSAGE.test(e.message);
}

export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  options: { delaysMs?: readonly number[]; onRetry?: (attempt: number, err: unknown) => void; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const delays = options.delaysMs ?? AI_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= delays.length || !isTransientAiError(err)) throw err;
      options.onRetry?.(attempt + 1, err);
      await sleep(delays[attempt]);
    }
  }
}
