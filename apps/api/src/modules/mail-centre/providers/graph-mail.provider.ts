import { BadRequestException } from '@nestjs/common';
import { requestJson, requestNoContent } from '../../../common/http/request-json';
import type {
  ComposeInput, ListMessagesParams, MailAddress, MailAttachmentContent, MailFolder, MailFolderRole,
  MailMessageDetail, MailMessagePage, MailMessageSummary, MailProvider,
} from '../mail.types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const WELL_KNOWN: Array<[string, MailFolderRole]> = [
  ['inbox', 'inbox'], ['sentitems', 'sent'], ['drafts', 'drafts'], ['deleteditems', 'trash'], ['junkemail', 'spam'], ['archive', 'archive'],
];
const SUMMARY_FIELDS = 'id,parentFolderId,subject,from,receivedDateTime,isRead,flag,hasAttachments,bodyPreview';

interface GAddr { emailAddress?: { name?: string; address?: string } }
interface GMsg {
  id: string; parentFolderId?: string; subject?: string; from?: GAddr; receivedDateTime?: string; isRead?: boolean;
  flag?: { flagStatus?: string }; hasAttachments?: boolean; bodyPreview?: string;
  toRecipients?: GAddr[]; ccRecipients?: GAddr[]; bccRecipients?: GAddr[];
  body?: { contentType?: string; content?: string };
  attachments?: Array<{ id: string; name?: string; contentType?: string; size?: number; isInline?: boolean }>;
}

const addr = (a?: GAddr): MailAddress | null => (a?.emailAddress?.address ? { name: a.emailAddress.name || undefined, address: a.emailAddress.address } : null);
const addrs = (l?: GAddr[]): MailAddress[] => (l ?? []).map(addr).filter((x): x is MailAddress => !!x);
const recips = (l: string[]) => l.map((address) => ({ emailAddress: { address } }));

export class GraphMailProvider implements MailProvider {
  constructor(private readonly token: string) {}

  private headers(extra: Record<string, string> = {}) { return { Authorization: `Bearer ${this.token}`, ...extra }; }
  private get<T>(url: string, extra: Record<string, string> = {}): Promise<T> {
    return requestJson<T>(url, { method: 'GET', headers: this.headers(extra), timeoutMs: 20_000 });
  }
  private send_<T>(method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> {
    return requestJson<T>(url, { method, body, headers: this.headers(), timeoutMs: 30_000 });
  }
  /** For calls whose reply is not used (Graph's send answers 202 with no body). */
  private act(method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<void> {
    return requestNoContent(url, { method, body, headers: this.headers(), timeoutMs: 30_000 });
  }

  async listFolders(): Promise<MailFolder[]> {
    const [all, ...known] = await Promise.all([
      this.get<{ value: Array<{ id: string; displayName: string; unreadItemCount?: number; totalItemCount?: number }> }>(`${GRAPH}/me/mailFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount`),
      ...WELL_KNOWN.map(([wk]) => this.get<{ id: string }>(`${GRAPH}/me/mailFolders/${wk}?$select=id`).catch(() => null)),
    ]);
    const roleById = new Map<string, MailFolderRole>();
    known.forEach((k, i) => { if (k) roleById.set(k.id, WELL_KNOWN[i][1]); });
    return all.value.map((f) => ({
      id: f.id, name: f.displayName, role: roleById.get(f.id) ?? 'other', unread: f.unreadItemCount ?? 0, total: f.totalItemCount ?? 0,
    }));
  }

  private summary(m: GMsg, folderId: string): MailMessageSummary {
    return {
      id: m.id, folderId: m.parentFolderId ?? folderId, from: addr(m.from), subject: m.subject ?? '',
      preview: (m.bodyPreview ?? '').slice(0, 200), receivedAt: m.receivedDateTime ?? new Date(0).toISOString(),
      isRead: !!m.isRead, isStarred: m.flag?.flagStatus === 'flagged', hasAttachments: !!m.hasAttachments,
    };
  }

  async listMessages(p: ListMessagesParams): Promise<MailMessagePage> {
    let url: string;
    if (p.cursor) {
      // The cursor is a Graph nextLink handed to us by the client: it must be Graph, or our bearer token would leak.
      if (!p.cursor.startsWith(`${GRAPH}/`)) throw new BadRequestException('Invalid cursor.');
      url = p.cursor;
    } else {
      const base = `${GRAPH}/me/mailFolders/${encodeURIComponent(p.folderId)}/messages?$top=${p.limit}&$select=${SUMMARY_FIELDS}`;
      if (p.search?.trim()) {
        // Graph cannot combine $search with $filter/$orderby; unread/starred are applied after the fetch.
        url = `${base}&$search="${p.search.trim().replace(/["\\]/g, ' ').slice(0, 200)}"`;
      } else {
        const filters: string[] = [];
        if (p.unreadOnly) filters.push('isRead eq false');
        if (p.starredOnly) filters.push(`flag/flagStatus eq 'flagged'`);
        url = `${base}&$orderby=receivedDateTime desc${filters.length ? `&$filter=${encodeURIComponent(filters.join(' and ')).replace(/%20/g, ' ')}` : ''}`;
      }
    }
    const res = await this.get<{ value: GMsg[]; '@odata.nextLink'?: string }>(url, { ConsistencyLevel: 'eventual' });
    let msgs = res.value.map((m) => this.summary(m, p.folderId));
    if (p.search?.trim()) {
      if (p.unreadOnly) msgs = msgs.filter((m) => !m.isRead);
      if (p.starredOnly) msgs = msgs.filter((m) => m.isStarred);
    }
    return { messages: msgs, nextCursor: res['@odata.nextLink'] ?? null };
  }

  async getMessage(id: string): Promise<MailMessageDetail> {
    const m = await this.get<GMsg>(`${GRAPH}/me/messages/${encodeURIComponent(id)}?$select=${SUMMARY_FIELDS},toRecipients,ccRecipients,bccRecipients,body&$expand=attachments($select=id,name,contentType,size,isInline)`);
    const html = m.body?.contentType?.toLowerCase() === 'html';
    return {
      ...this.summary(m, ''), to: addrs(m.toRecipients), cc: addrs(m.ccRecipients), bcc: addrs(m.bccRecipients),
      bodyHtml: html ? (m.body?.content ?? '') : null, bodyText: html ? null : (m.body?.content ?? ''),
      attachments: (m.attachments ?? []).filter((a) => !a.isInline).map((a) => ({ id: a.id, name: a.name ?? 'attachment', contentType: a.contentType ?? 'application/octet-stream', size: a.size ?? 0 })),
    };
  }

  async getAttachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent> {
    const a = await this.get<{ name?: string; contentType?: string; contentBytes?: string }>(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    if (!a.contentBytes) throw new BadRequestException('This attachment cannot be downloaded.');
    return { name: a.name ?? 'attachment', contentType: a.contentType ?? 'application/octet-stream', content: Buffer.from(a.contentBytes, 'base64') };
  }

  async setRead(id: string, isRead: boolean): Promise<void> { await this.act('PATCH', `${GRAPH}/me/messages/${encodeURIComponent(id)}`, { isRead }); }
  async setStarred(id: string, s: boolean): Promise<void> { await this.act('PATCH', `${GRAPH}/me/messages/${encodeURIComponent(id)}`, { flag: { flagStatus: s ? 'flagged' : 'notFlagged' } }); }
  async archive(id: string): Promise<void> { await this.act('POST', `${GRAPH}/me/messages/${encodeURIComponent(id)}/move`, { destinationId: 'archive' }); }
  async trash(id: string): Promise<void> { await this.act('POST', `${GRAPH}/me/messages/${encodeURIComponent(id)}/move`, { destinationId: 'deleteditems' }); }

  private payload(i: ComposeInput) {
    return {
      subject: i.subject,
      body: i.bodyHtml ? { contentType: 'HTML', content: i.bodyHtml } : { contentType: 'Text', content: i.bodyText },
      toRecipients: recips(i.to), ccRecipients: recips(i.cc), bccRecipients: recips(i.bcc),
    };
  }

  // Draft first (so replies keep Graph's own threading), attachments added to the draft, then send that draft.
  private async buildDraft(i: ComposeInput): Promise<string> {
    let draftId: string;
    if (i.inReplyTo) {
      const op = i.inReplyTo.mode === 'forward' ? 'createForward' : i.inReplyTo.mode === 'replyAll' ? 'createReplyAll' : 'createReply';
      const d = await this.send_<{ id: string }>('POST', `${GRAPH}/me/messages/${encodeURIComponent(i.inReplyTo.messageId)}/${op}`, {});
      draftId = d.id;
      await this.act('PATCH', `${GRAPH}/me/messages/${draftId}`, this.payload(i));
    } else {
      draftId = (await this.send_<{ id: string }>('POST', `${GRAPH}/me/messages`, this.payload(i))).id;
    }
    for (const a of i.attachments) {
      await this.act('POST', `${GRAPH}/me/messages/${draftId}/attachments`, {
        '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.contentType, contentBytes: a.content.toString('base64'),
      });
    }
    return draftId;
  }

  async send(i: ComposeInput): Promise<void> {
    const id = await this.buildDraft(i);
    await this.act('POST', `${GRAPH}/me/messages/${id}/send`, {});
  }

  async saveDraft(i: ComposeInput): Promise<{ draftId: string }> { return { draftId: await this.buildDraft(i) }; }
}
