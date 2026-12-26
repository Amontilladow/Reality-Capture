import { safeRequest, SsrfBlockedError, validateUrlShape, type SafeRequestOptions, type SafeResponse } from '../../../common/net/ssrf-guard';
import { HttpRequestError } from '../../../common/http/request-json';

// Client for OpenInbox's Inbox API (https://<instance>/api/v1, API.md in sums001/OpenInbox).
// The instance URL is chosen by an administrator (intake) or a user (Mail page), so every call goes through the
// SSRF guard: https only, port 443, public addresses only, checked at connect time. Redirects are never followed,
// so the bearer key can only ever be sent to the host that was configured.

export interface OiAddress { name?: string; address: string }

export interface OiMailbox { id: number; address: string; displayName: string; kind: string; canSend: boolean; addresses: string[] }

export interface OiMessageListItem {
  id: number; threadId: number; mailboxId: number; folder: string; direction: 'in' | 'out'; status: string;
  messageId: string | null; from: OiAddress; to: OiAddress[]; cc: OiAddress[]; subject: string; snippet: string;
  sentAt: number; receivedAt: number; isRead: boolean; hasAttachments: boolean;
}

export interface OiAttachmentMeta { id: number; filename: string; contentType: string; size: number; inline: boolean; contentId: string | null; stored: boolean }

export interface OiMessage {
  id: number; threadId?: number; mailboxId?: number; folder?: string; direction: 'in' | 'out'; status: string;
  from: OiAddress; to: OiAddress[]; cc: OiAddress[]; bcc?: OiAddress[]; replyTo?: OiAddress | null; deliveredTo?: string | null;
  subject: string; snippet: string; sentAt: number; receivedAt?: number; isRead: boolean; text: string; html: string | null;
  messageId: string | null; attachments: OiAttachmentMeta[];
}

export interface OiThreadSummary {
  id: number; mailboxId: number; folder: string; subject: string; snippet: string; participants: OiAddress[];
  messageCount: number; unreadCount: number; hasAttachments: boolean; starred: boolean; lastMessageAt: number;
}

export interface OiSendInput {
  from: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string; html?: string;
  inReplyTo?: number; attachments?: Array<{ filename: string; contentType: string; content: string }>;
}

export type OiThreadAction = 'read' | 'unread' | 'star' | 'unstar' | 'archive' | 'inbox' | 'spam' | 'notspam' | 'trash';

export type Transport = (url: string, options: SafeRequestOptions) => Promise<SafeResponse>;

const JSON_LIMIT = 10 * 1024 * 1024;
/** OpenInbox's own per-attachment cap is 20 MB; reading stops a little above it. */
export const OI_MAX_ATTACHMENT_BYTES = 21 * 1024 * 1024;

/** Normalises and checks an instance URL: https, no path beyond '/', no credentials, public host. Returns the origin. */
export function normaliseOpenInboxBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
  const url = validateUrlShape(trimmed);
  if (url.search || url.hash || (url.pathname && url.pathname !== '/')) throw new SsrfBlockedError('Use the instance address only, e.g. https://mail.example.com');
  return url.origin;
}

export class OpenInboxClient {
  private readonly base: string;

  constructor(baseUrl: string, private readonly apiKey: string, private readonly transport: Transport = safeRequest) {
    this.base = `${normaliseOpenInboxBaseUrl(baseUrl)}/api/v1`;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown, extra: Record<string, string> = {}, maxBytes = JSON_LIMIT): Promise<SafeResponse> {
    const url = `${this.base}${path}`;
    const res = await this.transport(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: 'application/json',
        'User-Agent': 'M4OS-OpenInbox',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: 20_000,
      maxBytes,
      maxRedirects: 0,
    });
    if (res.status < 200 || res.status >= 300) throw new HttpRequestError(res.status, url, res.body.toString('utf8').slice(0, 300));
    return res;
  }

  private async json<T>(method: 'GET' | 'POST', path: string, body?: unknown, extra?: Record<string, string>): Promise<T> {
    const res = await this.call(method, path, body, extra);
    const text = res.body.toString('utf8');
    return (text ? JSON.parse(text) : undefined) as T;
  }

  me() { return this.json<{ user: { id: number; email: string; name: string; role: string }; key: { scopes: string[] } }>('GET', '/me'); }

  async mailboxes(): Promise<OiMailbox[]> { return (await this.json<{ mailboxes: OiMailbox[] }>('GET', '/mailboxes')).mailboxes ?? []; }

  /** Received inbox mail after `cursor`, oldest first (the API's polling order). Without a cursor, starts at `since`. */
  listNewMessages(p: { cursor?: string | null; since?: number; limit?: number }) {
    const q = new URLSearchParams({ direction: 'in', limit: String(p.limit ?? 50) });
    if (p.cursor) q.set('cursor', p.cursor); else if (p.since !== undefined) q.set('since', String(p.since));
    return this.json<{ messages: OiMessageListItem[]; nextCursor: string }>('GET', `/messages?${q.toString()}`);
  }

  getMessage(id: number | string) { return this.json<OiMessage>('GET', `/messages/${encodeURIComponent(String(id))}`); }

  getThread(id: number | string) { return this.json<{ thread: OiThreadSummary; messages: OiMessage[] }>('GET', `/threads/${encodeURIComponent(String(id))}`); }

  listThreads(p: { view: string; cursor?: string; limit: number }) {
    const q = new URLSearchParams({ view: p.view, limit: String(p.limit) });
    if (p.cursor) q.set('cursor', p.cursor);
    return this.json<{ threads: OiThreadSummary[]; nextCursor: string | null }>('GET', `/threads?${q.toString()}`);
  }

  async search(q: string, limit: number): Promise<OiThreadSummary[]> {
    return (await this.json<{ threads: OiThreadSummary[] }>('GET', `/search?${new URLSearchParams({ q, limit: String(limit) }).toString()}`)).threads ?? [];
  }

  async threadAction(threadIds: number[], action: OiThreadAction): Promise<void> { await this.json('POST', '/threads/actions', { threadIds, action }); }

  send(input: OiSendInput, idempotencyKey?: string) {
    return this.json<{ id: number; status: string; error: string | null }>('POST', '/messages', input, idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {});
  }

  /** The attachment's bytes. The content type and name come from OpenInbox's response headers. */
  async getAttachment(id: number | string): Promise<{ content: Buffer; contentType: string; filename: string | null }> {
    const res = await this.call('GET', `/attachments/${encodeURIComponent(String(id))}`, undefined, { Accept: '*/*' }, OI_MAX_ATTACHMENT_BYTES);
    const ct = res.headers['content-type'];
    const cd = res.headers['content-disposition'];
    return {
      content: res.body,
      contentType: (Array.isArray(ct) ? ct[0] : ct)?.split(';')[0].trim() || 'application/octet-stream',
      filename: filenameFromDisposition(Array.isArray(cd) ? cd[0] : cd),
    };
  }
}

export function filenameFromDisposition(cd: string | undefined): string | null {
  if (!cd) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
  if (star) { try { return decodeURIComponent(star[1].trim()); } catch { /* fall through */ } }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(cd);
  return plain ? plain[1].trim() : null;
}
