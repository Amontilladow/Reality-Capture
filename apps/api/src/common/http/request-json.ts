/**
 * Outbound HTTP rule for apps/api: use native fetch, with a timeout, through
 * these helpers for JSON and form calls (or fetch directly for byte downloads
 * and multipart uploads, always with AbortSignal.timeout). apps/api has no
 * axios dependency; do not add one.
 */
export class HttpRequestError extends Error {
  constructor(readonly status: number, readonly url: string, readonly body: string) {
    super(`HTTP ${status} from ${new URL(url).pathname}${body ? `: ${body.slice(0, 200)}` : ''}`);
    this.name = 'HttpRequestError';
  }

  /** The reply body parsed as JSON, or the raw text when it isn't JSON. */
  get json(): unknown {
    try { return JSON.parse(this.body); } catch { return this.body; }
  }
}

export interface RequestJsonOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Sent as application/x-www-form-urlencoded instead of a JSON body. */
  form?: Record<string, string>;
  headers?: Record<string, string>;
  timeoutMs: number;
}

/** Sends `body` as JSON (or `form` url-encoded) and parses a JSON reply; throws HttpRequestError on a non-2xx status. */
export async function requestJson<T>(url: string, { method = 'POST', body, form, headers, timeoutMs }: RequestJsonOptions): Promise<T> {
  const contentType = form ? 'application/x-www-form-urlencoded' : body === undefined ? undefined : 'application/json';
  const res = await fetch(url, {
    method,
    headers: { ...(contentType ? { 'Content-Type': contentType } : {}), ...headers },
    body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new HttpRequestError(res.status, url, await res.text().catch(() => ''));
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
