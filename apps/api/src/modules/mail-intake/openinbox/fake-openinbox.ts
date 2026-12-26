import type { SafeRequestOptions, SafeResponse } from '../../../common/net/ssrf-guard';
import type { OiMessage, OiMessageListItem } from './openinbox.client';

/** Test double of an OpenInbox instance's Inbox API, answering through the client's transport seam. */
export class FakeOpenInbox {
  calls: Array<{ method: string; path: string; headers: Record<string, string>; body?: unknown; options: SafeRequestOptions }> = [];
  key = 'oik_test_key';
  scopes = ['read', 'send', 'modify'];
  messages: OiMessage[] = [];
  attachments = new Map<number, { content: Buffer; contentType: string; filename: string }>();
  threads = new Map<number, OiMessage[]>();
  mailboxes = [{ id: 3, address: 'ybv-rfi@m4os.com', displayName: 'YBV RFI', kind: 'shared', canSend: true, addresses: ['ybv-rfi@m4os.com'] }];
  failNext: number | null = null;

  listItem(m: OiMessage): OiMessageListItem {
    return {
      id: m.id, threadId: m.threadId ?? m.id, mailboxId: 3, folder: m.folder ?? 'inbox', direction: m.direction, status: 'received', messageId: m.messageId,
      from: m.from, to: m.to, cc: m.cc, subject: m.subject, snippet: m.snippet, sentAt: m.sentAt, receivedAt: m.receivedAt ?? m.sentAt, isRead: false, hasAttachments: m.attachments.length > 0,
    };
  }

  transport = async (url: string, options: SafeRequestOptions): Promise<SafeResponse> => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api\/v1/, '');
    const headers = (options.headers ?? {}) as Record<string, string>;
    this.calls.push({ method: options.method ?? 'GET', path: `${path}${u.search}`, headers, body: options.body ? JSON.parse(String(options.body)) : undefined, options });
    const json = (status: number, body: unknown): SafeResponse => ({ status, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)), finalUrl: url });
    if (this.failNext) { const s = this.failNext; this.failNext = null; return json(s, { error: { code: 'x', message: 'x' } }); }
    if (headers.Authorization !== `Bearer ${this.key}`) return json(401, { error: { code: 'unauthorized', message: 'bad key' } });
    if (path === '/me') return json(200, { user: { id: 1, email: 'owner@m4os.com', name: 'Owner', role: 'owner' }, key: { id: 7, kind: 'key', scopes: this.scopes, mailboxIds: null } });
    if (path === '/mailboxes') return json(200, { mailboxes: this.mailboxes });
    if (path === '/messages' && (options.method ?? 'GET') === 'GET') {
      const after = Number(u.searchParams.get('cursor') ?? (u.searchParams.has('since') ? this.messages.length : 0));
      const limit = Number(u.searchParams.get('limit') ?? 50);
      const page = this.messages.slice(after, after + limit);
      return json(200, { messages: page.map((m) => this.listItem(m)), nextCursor: String(after + page.length) });
    }
    if (path === '/messages' && options.method === 'POST') return json(201, { id: 9000, threadId: 1, status: 'sent', error: null });
    const msg = /^\/messages\/(\d+)$/.exec(path);
    if (msg) { const m = this.messages.find((x) => x.id === Number(msg[1])); return m ? json(200, m) : json(404, { error: { code: 'not_found' } }); }
    const thread = /^\/threads\/(\d+)$/.exec(path);
    if (thread) {
      const list = this.threads.get(Number(thread[1])) ?? this.messages.filter((m) => (m.threadId ?? m.id) === Number(thread[1]));
      if (!list.length) return json(404, { error: { code: 'not_found' } });
      return json(200, { thread: { id: Number(thread[1]), mailboxId: 3, folder: 'inbox', subject: list[0].subject, snippet: list[0].snippet, participants: [list[0].from], messageCount: list.length, unreadCount: 1, hasAttachments: false, starred: false, lastMessageAt: list.at(-1)!.sentAt }, messages: list });
    }
    if (path === '/threads') return json(200, { threads: [{ id: 11, mailboxId: 3, folder: 'inbox', subject: 'Hello', snippet: 'Hi', participants: [{ name: 'Ann', address: 'ann@x.com' }], messageCount: 1, unreadCount: 0, hasAttachments: true, starred: true, lastMessageAt: 1767000000000 }], nextCursor: 'c2' });
    if (path === '/search') return json(200, { threads: [] });
    if (path === '/threads/actions') return json(200, { ok: true, count: 1 });
    const a = /^\/attachments\/(\d+)$/.exec(path);
    if (a) {
      const f = this.attachments.get(Number(a[1]));
      if (!f) return json(404, { error: { code: 'not_found' } });
      return { status: 200, headers: { 'content-type': `${f.contentType}; charset=binary`, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}` }, body: f.content, finalUrl: url };
    }
    return json(404, { error: { code: 'not_found' } });
  };
}

let nextId = 100;
export function oiMessage(over: Partial<OiMessage> = {}): OiMessage {
  const id = over.id ?? nextId++;
  return {
    id, threadId: id, mailboxId: 3, folder: 'inbox', direction: 'in', status: 'received', from: { name: 'Consultant', address: 'eng@pmc.ae' },
    to: [{ name: '', address: 'ybv-rfi@m4os.com' }], cc: [], deliveredTo: null, subject: 'Sleeve clash at grid C4', snippet: 'Please advise',
    sentAt: 1767000000000, receivedAt: 1767000001000, isRead: false, text: 'Please advise the sleeve size at grid C4.', html: null,
    messageId: `<m${id}@pmc.ae>`, attachments: [], ...over,
  };
}
