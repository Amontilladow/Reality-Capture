import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ImapFlow, type FetchMessageObject, type ListResponse, type SearchObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import * as nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import type {
  ComposeInput, ImapAccountConfig, ListMessagesParams, MailAddress, MailAttachmentContent, MailFolder, MailFolderRole,
  MailMessageDetail, MailMessagePage, MailMessageSummary, MailProvider,
} from '../mail.types';
import { ALLOWED_IMAP_PORTS, ALLOWED_SMTP_PORTS, resolveSafeHost } from '../mail-host-guard';

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const SPECIAL: Record<string, MailFolderRole> = {
  '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'spam', '\\Archive': 'archive', '\\Flagged': 'starred',
};

const enc = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const dec = (s: string) => Buffer.from(s, 'base64url').toString('utf8');
export const encodeFolderId = enc;
const encodeMsgId = (path: string, uid: number | string) => enc(`${path}\n${uid}`);
function decodeMsgId(id: string): { path: string; uid: number } {
  const [path, uid] = dec(id).split('\n');
  const n = Number(uid);
  if (!path || !Number.isInteger(n) || n <= 0) throw new NotFoundException('Message not found.');
  return { path, uid: n };
}
const addr = (a?: { name?: string; address?: string }): MailAddress | null => (a?.address ? { name: a.name || undefined, address: a.address } : null);

export class ImapMailProvider implements MailProvider {
  constructor(
    private readonly cfg: ImapAccountConfig,
    private readonly email: string,
    private readonly password: string,
    private readonly resolve: typeof resolveSafeHost = resolveSafeHost,
  ) {}

  /** Connect to the address validated by the SSRF guard, keeping the host name for TLS verification. */
  private async open(): Promise<ImapFlow> {
    const t = await this.resolve(this.cfg.imapHost, this.cfg.imapPort, ALLOWED_IMAP_PORTS);
    const client = new ImapFlow({
      host: t.address, port: this.cfg.imapPort, secure: this.cfg.imapPort === 993, doSTARTTLS: this.cfg.imapPort === 143 ? true : undefined,
      servername: t.servername, tls: { servername: t.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      auth: { user: this.cfg.username, pass: this.password }, logger: false,
      socketTimeout: 30_000, greetingTimeout: 15_000, connectionTimeout: 15_000,
    } as ConstructorParameters<typeof ImapFlow>[0]);
    client.on('error', () => undefined);
    await client.connect();
    return client;
  }

  private async withClient<T>(fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = await this.open();
    try { return await fn(c); } finally { await c.logout().catch(() => undefined); }
  }

  /** Cheap credential check used when an account is first added. */
  async verify(): Promise<void> { await this.withClient(async (c) => { await c.list(); }); }

  private roleOf(f: ListResponse): MailFolderRole {
    if (f.path.toUpperCase() === 'INBOX') return 'inbox';
    return (f.specialUse && SPECIAL[f.specialUse]) || 'other';
  }

  async listFolders(): Promise<MailFolder[]> {
    return this.withClient(async (c) => {
      // STATUS is asked per folder and tolerated individually: one odd folder (Gmail has several) must not fail the whole list.
      const list = (await c.list()).filter((f) => !f.flags?.has('\\Noselect') && !f.flags?.has('\\NonExistent'));
      const out: MailFolder[] = [];
      for (const f of list) {
        let unread = 0; let total = 0;
        try {
          const st = await c.status(f.path, { messages: true, unseen: true });
          if (st) { unread = st.unseen ?? 0; total = st.messages ?? 0; }
        } catch { /* counts stay 0 */ }
        out.push({ id: enc(f.path), name: f.name, role: this.roleOf(f), unread, total });
      }
      return out;
    });
  }

  private summary(path: string, m: FetchMessageObject): MailMessageSummary {
    const flags = m.flags ?? new Set<string>();
    const bs = JSON.stringify(m.bodyStructure ?? {});
    return {
      id: encodeMsgId(path, m.uid), folderId: enc(path), from: addr(m.envelope?.from?.[0]), subject: m.envelope?.subject ?? '',
      preview: '', receivedAt: new Date(m.internalDate ?? m.envelope?.date ?? 0).toISOString(),
      isRead: flags.has('\\Seen'), isStarred: flags.has('\\Flagged'), hasAttachments: /"disposition":"attachment"/.test(bs),
    };
  }

  async listMessages(p: ListMessagesParams): Promise<MailMessagePage> {
    const path = dec(p.folderId);
    const offset = p.cursor ? Number(p.cursor) : 0;
    if (!Number.isInteger(offset) || offset < 0) throw new BadRequestException('Invalid cursor.');
    return this.withClient(async (c) => {
      const lock = await c.getMailboxLock(path, { readOnly: true });
      try {
        const q: SearchObject = {};
        if (p.unreadOnly) q.seen = false;
        if (p.starredOnly) q.flagged = true;
        if (p.search?.trim()) q.text = p.search.trim().slice(0, 200);
        const found = await c.search(Object.keys(q).length ? q : { all: true }, { uid: true });
        const uids = (found || []).sort((a, b) => b - a);
        const page = uids.slice(offset, offset + p.limit);
        const messages: MailMessageSummary[] = [];
        if (page.length) {
          for await (const m of c.fetch(page.join(','), { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true }, { uid: true })) {
            messages.push(this.summary(path, m));
          }
        }
        messages.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
        return { messages, nextCursor: offset + p.limit < uids.length ? String(offset + p.limit) : null };
      } finally { lock.release(); }
    });
  }

  private async fetchParsed(id: string) {
    const { path, uid } = decodeMsgId(id);
    return this.withClient(async (c) => {
      const lock = await c.getMailboxLock(path, { readOnly: true });
      try {
        const m = await c.fetchOne(String(uid), { uid: true, flags: true, envelope: true, internalDate: true, size: true, source: true }, { uid: true });
        if (!m) throw new NotFoundException('Message not found.');
        if ((m.size ?? 0) > MAX_MESSAGE_BYTES) throw new BadRequestException('Message is too large to open here.');
        return { path, m, parsed: await simpleParser(m.source as Buffer) };
      } finally { lock.release(); }
    });
  }

  async getMessage(id: string): Promise<MailMessageDetail> {
    const { path, m, parsed } = await this.fetchParsed(id);
    const list = (a: unknown): MailAddress[] => {
      const arr = Array.isArray(a) ? a : a ? [a] : [];
      return arr.flatMap((x: { value?: Array<{ name?: string; address?: string }> }) => x.value ?? []).map(addr).filter((x): x is MailAddress => !!x);
    };
    const text = parsed.text ?? '';
    return {
      ...this.summary(path, m), preview: text.replace(/\s+/g, ' ').slice(0, 200),
      subject: parsed.subject ?? m.envelope?.subject ?? '',
      to: list(parsed.to), cc: list(parsed.cc), bcc: list(parsed.bcc),
      bodyHtml: typeof parsed.html === 'string' ? parsed.html : null, bodyText: text,
      attachments: parsed.attachments.filter((a) => a.contentDisposition !== 'inline' || !a.cid).map((a, i) => ({
        id: String(i), name: a.filename ?? `attachment-${i + 1}`, contentType: a.contentType, size: a.size,
      })),
    };
  }

  async getAttachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent> {
    const { parsed } = await this.fetchParsed(messageId);
    const visible = parsed.attachments.filter((a) => a.contentDisposition !== 'inline' || !a.cid);
    const a = visible[Number(attachmentId)];
    if (!a) throw new NotFoundException('Attachment not found.');
    return { name: a.filename ?? 'attachment', contentType: a.contentType, content: a.content };
  }

  private async withMessage(id: string, fn: (c: ImapFlow, path: string, uid: number) => Promise<unknown>): Promise<void> {
    const { path, uid } = decodeMsgId(id);
    await this.withClient(async (c) => {
      const lock = await c.getMailboxLock(path);
      try { await fn(c, path, uid); } finally { lock.release(); }
    });
  }

  async setRead(id: string, isRead: boolean): Promise<void> {
    await this.withMessage(id, (c, _p, uid) => isRead ? c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }) : c.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true }));
  }
  async setStarred(id: string, s: boolean): Promise<void> {
    await this.withMessage(id, (c, _p, uid) => s ? c.messageFlagsAdd(String(uid), ['\\Flagged'], { uid: true }) : c.messageFlagsRemove(String(uid), ['\\Flagged'], { uid: true }));
  }

  private async moveToRole(id: string, role: MailFolderRole, missing: string): Promise<void> {
    const { path, uid } = decodeMsgId(id);
    await this.withClient(async (c) => {
      const folders = await c.list();
      const dest = folders.find((f) => this.roleOf(f) === role);
      if (!dest) throw new BadRequestException(missing);
      const lock = await c.getMailboxLock(path);
      try { await c.messageMove(String(uid), dest.path, { uid: true }); } finally { lock.release(); }
    });
  }
  async archive(id: string): Promise<void> { await this.moveToRole(id, 'archive', 'This mailbox has no Archive folder.'); }
  async trash(id: string): Promise<void> { await this.moveToRole(id, 'trash', 'This mailbox has no Trash folder.'); }

  private async raw(i: ComposeInput, c?: ImapFlow): Promise<{ raw: Buffer; envelope: { from: string; to: string[] } }> {
    let inReplyTo: string | undefined;
    let references: string | undefined;
    if (i.inReplyTo && c) {
      const { path, uid } = decodeMsgId(i.inReplyTo.messageId);
      const lock = await c.getMailboxLock(path, { readOnly: true });
      try {
        const o = await c.fetchOne(String(uid), { uid: true, envelope: true }, { uid: true });
        if (o && o.envelope?.messageId && i.inReplyTo.mode !== 'forward') { inReplyTo = o.envelope.messageId; references = o.envelope.messageId; }
      } finally { lock.release(); }
    }
    const mail = new MailComposer({
      from: this.email, to: i.to, cc: i.cc, bcc: i.bcc, subject: i.subject, text: i.bodyText, html: i.bodyHtml,
      inReplyTo, references, attachments: i.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    });
    const raw = await mail.compile().build();
    return { raw, envelope: { from: this.email, to: [...i.to, ...i.cc, ...i.bcc] } };
  }

  private async smtpTransport() {
    const t = await this.resolve(this.cfg.smtpHost, this.cfg.smtpPort, ALLOWED_SMTP_PORTS);
    return nodemailer.createTransport({
      host: t.address, port: this.cfg.smtpPort, secure: this.cfg.smtpPort === 465, requireTLS: this.cfg.smtpPort === 587,
      tls: { servername: t.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      auth: { user: this.cfg.username, pass: this.password }, connectionTimeout: 15_000, socketTimeout: 30_000,
    });
  }

  /** Checks both the IMAP and the SMTP sign-in, used when an account is first added. */
  async verifySmtp(): Promise<void> { await (await this.smtpTransport()).verify(); }

  async verifyAll(): Promise<void> {
    await this.verify();
    await this.verifySmtp();
  }

  async send(i: ComposeInput): Promise<void> {
    const transport = await this.smtpTransport();
    const built = await this.withClient((c) => this.raw(i, c));
    // Most providers (Gmail, Microsoft, Fastmail) file the sent copy themselves, so none is appended here.
    await transport.sendMail({ envelope: built.envelope, raw: built.raw });
  }

  async saveDraft(i: ComposeInput): Promise<{ draftId: string }> {
    return this.withClient(async (c) => {
      const folders = await c.list();
      const drafts = folders.find((f) => this.roleOf(f) === 'drafts');
      if (!drafts) throw new BadRequestException('This mailbox has no Drafts folder.');
      const { raw } = await this.raw(i, c);
      const res = await c.append(drafts.path, raw, ['\\Draft', '\\Seen']);
      return { draftId: res && res.uid ? encodeMsgId(drafts.path, res.uid) : '' };
    });
  }
}
