import { HttpRequestError } from '../../../common/http/request-json';

// The AI reading service is a separate process that restarts on every deploy and can be killed
// when it runs out of memory. A call made in that window fails with a connection error, and the
// drawing used to be saved with nothing read (no revision). These helpers retry only that kind of
// failure -- never a real answer such as a 4xx -- after a short wait.

// Waits between attempts: 3s, 8s, 20s, 40s (about 70s in total, longer than a service restart).
export const AI_RETRY_DELAYS_MS: readonly number[] = [3_000, 8_000, 20_000, 40_000];

// Node's fetch (undici) reports a connection the AI service dropped mid-request, as an out-of-memory
// restart does, as TypeError('fetch failed') with cause.code UND_ERR_SOCKET ("other side closed"). On
// Dec 24 two drawings came back with nothing read, without a retry, because that code was missing here.
const TRANSIENT_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH',
  'UND_ERR_SOCKET', 'UND_ERR_CLOSED', 'UND_ERR_CONNECT_TIMEOUT',
]);
const TRANSIENT_MESSAGE = /econnrefused|econnreset|socket hang up|other side closed|etimedout|timeout of \d+ms exceeded|eai_again|network error/i;
const TRANSIENT_STATUS = new Set([502, 503, 504]);

// The AI client calls go through requestJson (fetch): a bad gateway arrives as
// an HttpRequestError, a refused connection as fetch's TypeError with the
// system code on `cause`, and a timeout as AbortSignal's TimeoutError.
export function isTransientAiError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof HttpRequestError) return TRANSIENT_STATUS.has(err.status);
  const e = err as { code?: unknown; name?: unknown; message?: unknown; cause?: { code?: unknown } };
  if (typeof e.code === 'string' && TRANSIENT_CODES.has(e.code)) return true;
  if (typeof e.cause?.code === 'string' && TRANSIENT_CODES.has(e.cause.code)) return true;
  if (e.name === 'TimeoutError') return true;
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
