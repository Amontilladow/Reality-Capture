/**
 * Outbound HTTP rule for apps/api: use native fetch, with a timeout, through
 * this helper for JSON calls (or fetch directly for byte downloads and
 * multipart uploads, always with AbortSignal.timeout). @nestjs/axios
 * HttpService remains only in the older Microsoft/Google OAuth clients
 * (mail, email-integration, calendar, SharePoint) until they are migrated;
 * do not add new HttpService callers.
 */
export class HttpRequestError extends Error {
  constructor(readonly status: number, readonly url: string, readonly body: string) {
    super(`HTTP ${status} from ${new URL(url).pathname}${body ? `: ${body.slice(0, 200)}` : ''}`);
    this.name = 'HttpRequestError';
  }
}

export interface RequestJsonOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs: number;
}

/** Sends `body` as JSON and parses a JSON reply; throws HttpRequestError on a non-2xx status. */
export async function requestJson<T>(url: string, { method = 'POST', body, headers, timeoutMs }: RequestJsonOptions): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new HttpRequestError(res.status, url, await res.text().catch(() => ''));
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
