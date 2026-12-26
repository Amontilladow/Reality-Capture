import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { OpenInboxClient, OiAddress, OiMessage, OiThreadSummary } from '../../mail-intake/openinbox/openinbox.client';
import type {
  ComposeInput, ListMessagesParams, MailAddress, MailAttachmentContent, MailFolder, MailFolderRole, MailMessageDetail, MailMessagePage,
  MailMessageSummary, MailProvider,
} from '../mail.types';

// OpenInbox (self-hosted mail on Cloudflare) through its Inbox API. OpenInbox works in conversations, so a Mail
// page "message" here is one conversation: the list shows conversations, the reader shows the newest message of
// one, and read/star/archive/trash act on the whole conversation, the way OpenInbox's own app does.
const VIEWS: Array<[string, MailFolderRole, string]> = [
  ['inbox', 'inbox', 'Inbox'], ['starred', 'starred', 'Starred'], ['drafts', 'drafts', 'Drafts'], ['sent', 'sent', 'Sent'],
  ['archive', 'archive', 'Archive'], ['spam', 'spam', 'Spam'], ['trash', 'trash', 'Trash'],
];
const VIEW_IDS = new Set(VIEWS.map(([id]) => id));

const addr = (a?: OiAddress | null): MailAddress | null => (a?.address ? { name: a.name || undefined, address: a.address } : null);
const addrs = (l?: OiAddress[]): MailAddress[] => (l ?? []).map(addr).filter((x): x is MailAddress => !!x);
const threadId = (id: string): number => {
  if (!/^\d{1,15}$/.test(id)) throw new NotFoundException('Message not found.');
  return Number(id);
};

export class OpenInboxMailProvider implements MailProvider {
  constructor(private readonly client: OpenInboxClient, private readonly ownEmail: string) {}

  async listFolders(): Promise<MailFolder[]> {
    await this.client.mailboxes(); // fails fast on a revoked key or an unreachable instance
    return VIEWS.map(([id, role, name]) => ({ id, name, role, unread: 0, total: 0 }));
  }

  private summary(t: OiThreadSummary, folderId: string): MailMessageSummary {
    return {
      id: String(t.id), folderId, from: addr(t.participants?.[0]), subject: t.subject ?? '', preview: (t.snippet ?? '').slice(0, 200),
      receivedAt: new Date(t.lastMessageAt || 0).toISOString(), isRead: (t.unreadCount ?? 0) === 0, isStarred: !!t.starred, hasAttachments: !!t.hasAttachments,
    };
  }

  async listMessages(p: ListMessagesParams): Promise<MailMessagePage> {
    if (!VIEW_IDS.has(p.folderId)) throw new BadRequestException('Unknown folder.');
    let threads: OiThreadSummary[];
    let nextCursor: string | null = null;
    if (p.search?.trim()) {
      threads = await this.client.search(p.search.trim().slice(0, 200), p.limit);
    } else {
      // OpenInbox's cursor is opaque; it only ever goes back into a query parameter, never into a URL path or host.
      if (p.cursor && !/^[\w.:,-]{1,200}$/.test(p.cursor)) throw new BadRequestException('Invalid cursor.');
      const page = await this.client.listThreads({ view: p.folderId, cursor: p.cursor, limit: p.limit });
      threads = page.threads ?? [];
      nextCursor = page.nextCursor ?? null;
    }
    let msgs = threads.map((t) => this.summary(t, p.folderId));
    if (p.unreadOnly) msgs = msgs.filter((m) => !m.isRead);
    if (p.starredOnly) msgs = msgs.filter((m) => m.isStarred);
    return { messages: msgs, nextCursor };
  }

  private async newest(id: string): Promise<{ thread: OiThreadSummary; message: OiMessage }> {
    const { thread, messages } = await this.client.getThread(threadId(id));
    const message = [...(messages ?? [])].sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0)).at(-1);
    if (!message) throw new NotFoundException('Message not found.');
    return { thread, message };
  }

  async getMessage(id: string): Promise<MailMessageDetail> {
    const { thread, message: m } = await this.newest(id);
    let html = m.html;
    if (html === null && (m as { htmlDeferred?: boolean }).htmlDeferred) html = (await this.client.getMessage(m.id)).html;
    return {
      ...this.summary(thread, thread.folder ?? ''), from: addr(m.from), subject: m.subject ?? thread.subject ?? '',
      to: addrs(m.to), cc: addrs(m.cc), bcc: addrs(m.bcc),
      bodyHtml: html ?? null, bodyText: html ? null : (m.text ?? ''),
      attachments: (m.attachments ?? []).filter((a) => !a.inline).map((a) => ({ id: String(a.id), name: a.filename || 'attachment', contentType: a.contentType || 'application/octet-stream', size: a.size ?? 0 })),
    };
  }

  async getAttachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent> {
    // The attachment must belong to this conversation: the id from the request is never fetched on its own.
    const { messages } = await this.client.getThread(threadId(messageId));
    const meta = (messages ?? []).flatMap((m) => m.attachments ?? []).find((a) => String(a.id) === attachmentId);
    if (!meta) throw new NotFoundException('Attachment not found.');
    if (!meta.stored) throw new BadRequestException('OpenInbox did not keep this attachment.');
    const file = await this.client.getAttachment(meta.id);
    return { name: meta.filename || file.filename || 'attachment', contentType: file.contentType || meta.contentType, content: file.content };
  }

  async setRead(id: string, isRead: boolean): Promise<void> { await this.client.threadAction([threadId(id)], isRead ? 'read' : 'unread'); }
  async setStarred(id: string, s: boolean): Promise<void> { await this.client.threadAction([threadId(id)], s ? 'star' : 'unstar'); }
  async archive(id: string): Promise<void> { await this.client.threadAction([threadId(id)], 'archive'); }
  async trash(id: string): Promise<void> { await this.client.threadAction([threadId(id)], 'trash'); }

  /** The account's own address, if the key may send from it; otherwise the first address it may send from. */
  private async fromAddress(): Promise<string> {
    const boxes = (await this.client.mailboxes()).filter((b) => b.canSend);
    const own = this.ownEmail.toLowerCase();
    const match = boxes.find((b) => [b.address, ...(b.addresses ?? [])].some((a) => a.toLowerCase() === own));
    const from = match ? own : boxes[0]?.address;
    if (!from) throw new BadRequestException('This OpenInbox key cannot send from any mailbox. Give it the send permission.');
    return from;
  }

  async send(i: ComposeInput): Promise<void> {
    const from = await this.fromAddress();
    let inReplyTo: number | undefined;
    if (i.inReplyTo && i.inReplyTo.mode !== 'forward') {
      const { message } = await this.newest(i.inReplyTo.messageId);
      inReplyTo = message.id;
    }
    const res = await this.client.send({
      from, to: i.to, cc: i.cc, bcc: i.bcc, subject: i.subject, text: i.bodyText, html: i.bodyHtml, inReplyTo,
      attachments: i.attachments.length ? i.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content.toString('base64') })) : undefined,
    });
    if (res.status === 'failed' && !('retryAt' in res && (res as { retryAt?: number | null }).retryAt)) {
      throw new BadRequestException(res.error ? `OpenInbox could not send this message: ${res.error.slice(0, 200)}` : 'OpenInbox could not send this message.');
    }
  }

  async saveDraft(): Promise<{ draftId: string }> {
    throw new BadRequestException('OpenInbox accounts cannot save drafts from M4OS yet. Send the message, or keep it open.');
  }
}
