import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import * as nodemailer from 'nodemailer';
import { ImapMailProvider, encodeFolderId } from './imap-mail.provider';
import { ALLOWED_IMAP_PORTS, ALLOWED_SMTP_PORTS } from '../mail-host-guard';

jest.mock('imapflow', () => ({ ImapFlow: jest.fn() }));
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const msgId = (path: string, uid: number | string) => b64(`${path}\n${uid}`);

const RAW = Buffer.from([
  'From: Ali <ali@example.com>',
  'To: Moe <moe@example.com>, Sam <sam@example.com>',
  'Cc: cc@example.com',
  'Subject: Site visit',
  'Message-ID: <orig@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="B"',
  '',
  '--B',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Hello   team,\nsee   attached.',
  '--B',
  'Content-Type: text/plain; name="notes.txt"',
  'Content-Disposition: attachment; filename="notes.txt"',
  '',
  'attachment body',
  '--B--',
  '',
].join('\r\n'));

function makeClient() {
  const release = jest.fn();
  return {
    on: jest.fn(), connect: jest.fn(async () => undefined), logout: jest.fn(async () => undefined),
    list: jest.fn(async () => [] as unknown[]), status: jest.fn(),
    getMailboxLock: jest.fn(async () => ({ release })), release,
    search: jest.fn(async () => [] as number[]), fetch: jest.fn(), fetchOne: jest.fn(),
    messageFlagsAdd: jest.fn(async () => true), messageFlagsRemove: jest.fn(async () => true),
    messageMove: jest.fn(async () => true), append: jest.fn(),
  };
}

describe('ImapMailProvider', () => {
  const cfg = { imapHost: 'imap.example.com', imapPort: 993, smtpHost: 'smtp.example.com', smtpPort: 587, username: 'moe' };
  let client: ReturnType<typeof makeClient>;
  let resolve: jest.Mock;
  let provider: ImapMailProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    client = makeClient();
    (ImapFlow as unknown as jest.Mock).mockImplementation(() => client);
    resolve = jest.fn(async (host: string) => ({ address: '203.0.113.7', servername: host }));
    provider = new ImapMailProvider(cfg, 'moe@example.com', 'pw', resolve);
  });

  it('connects to the guarded address with TLS pinned to the host name and always logs out', async () => {
    client.logout.mockRejectedValueOnce(new Error('already closed'));
    await provider.verify();
    expect(resolve).toHaveBeenCalledWith('imap.example.com', 993, ALLOWED_IMAP_PORTS);
    const opts = (ImapFlow as unknown as jest.Mock).mock.calls[0][0];
    expect(opts).toMatchObject({ host: '203.0.113.7', port: 993, secure: true, servername: 'imap.example.com', auth: { user: 'moe', pass: 'pw' }, tls: { rejectUnauthorized: true } });
    expect(opts.doSTARTTLS).toBeUndefined();
    expect(client.list).toHaveBeenCalled();
    expect(client.logout).toHaveBeenCalled();
  });

  it('uses STARTTLS on port 143', async () => {
    provider = new ImapMailProvider({ ...cfg, imapPort: 143 }, 'moe@example.com', 'pw', resolve);
    await provider.verify();
    expect((ImapFlow as unknown as jest.Mock).mock.calls[0][0]).toMatchObject({ secure: false, doSTARTTLS: true });
  });

  it('lists selectable folders with roles and counts, tolerating a folder whose STATUS fails', async () => {
    client.list.mockResolvedValueOnce([
      { path: 'INBOX', name: 'Inbox', flags: new Set() },
      { path: 'Sent Items', name: 'Sent', specialUse: '\\Sent', flags: new Set() },
      { path: '[Gmail]', name: 'Gmail', flags: new Set(['\\Noselect']) },
      { path: 'Odd', name: 'Odd', flags: new Set() },
      { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
    ]);
    client.status.mockImplementation(async (path: string) => {
      if (path === 'Odd') throw new Error('bad');
      return { messages: 10, unseen: path === 'INBOX' ? 3 : undefined };
    });
    const folders = await provider.listFolders();
    expect(folders).toEqual([
      { id: encodeFolderId('INBOX'), name: 'Inbox', role: 'inbox', unread: 3, total: 10 },
      { id: encodeFolderId('Sent Items'), name: 'Sent', role: 'sent', unread: 0, total: 10 },
      { id: encodeFolderId('Odd'), name: 'Odd', role: 'other', unread: 0, total: 0 },
      { id: encodeFolderId('Spam'), name: 'Spam', role: 'spam', unread: 0, total: 10 },
    ]);
  });

  it('lists a page of messages newest first with a cursor, building the search from the filters', async () => {
    client.search.mockResolvedValueOnce([1, 5, 3, 4, 2]);
    client.fetch.mockImplementationOnce(async function* (range: string) {
      expect(range).toBe('5,4');
      yield { uid: 4, flags: new Set(['\\Seen']), envelope: { subject: 'Older', from: [{ name: 'A', address: 'a@x.com' }] }, internalDate: new Date('2026-12-01T00:00:00Z'), bodyStructure: { childNodes: [{ disposition: 'attachment' }] } };
      yield { uid: 5, flags: new Set(['\\Flagged']), envelope: { from: [{ address: 'b@x.com' }] }, internalDate: new Date('2026-12-02T00:00:00Z') };
    });
    const page = await provider.listMessages({ folderId: encodeFolderId('INBOX'), limit: 2, unreadOnly: true, starredOnly: true, search: '  steel  ' });
    expect(client.getMailboxLock).toHaveBeenCalledWith('INBOX', { readOnly: true });
    expect(client.search).toHaveBeenCalledWith({ seen: false, flagged: true, text: 'steel' }, { uid: true });
    expect(page.nextCursor).toBe('2');
    expect(page.messages.map((m) => m.subject)).toEqual(['', 'Older']);
    expect(page.messages[0]).toMatchObject({ id: msgId('INBOX', 5), from: { name: undefined, address: 'b@x.com' }, isRead: false, isStarred: true, hasAttachments: false });
    expect(page.messages[1]).toMatchObject({ isRead: true, isStarred: false, hasAttachments: true, from: { name: 'A', address: 'a@x.com' } });
    expect(client.release).toHaveBeenCalled();
  });

  it('searches everything without filters, returns no cursor on the last page and rejects a bad cursor', async () => {
    client.search.mockResolvedValueOnce([]);
    const page = await provider.listMessages({ folderId: encodeFolderId('INBOX'), limit: 20, cursor: '0' });
    expect(client.search).toHaveBeenCalledWith({ all: true }, { uid: true });
    expect(client.fetch).not.toHaveBeenCalled();
    expect(page).toEqual({ messages: [], nextCursor: null });
    await expect(provider.listMessages({ folderId: encodeFolderId('INBOX'), limit: 20, cursor: '-1' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(provider.listMessages({ folderId: encodeFolderId('INBOX'), limit: 20, cursor: 'abc' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('parses a full message with recipients, a whitespace-collapsed preview and its attachments', async () => {
    client.fetchOne.mockResolvedValueOnce({ uid: 9, flags: new Set(), envelope: { subject: 'env' }, internalDate: new Date('2026-12-03T00:00:00Z'), size: RAW.length, source: RAW });
    const m = await provider.getMessage(msgId('INBOX', 9));
    expect(client.fetchOne).toHaveBeenCalledWith('9', expect.objectContaining({ source: true }), { uid: true });
    expect(m.subject).toBe('Site visit');
    expect(m.to.map((a) => a.address)).toEqual(['moe@example.com', 'sam@example.com']);
    expect(m.cc).toEqual([{ name: undefined, address: 'cc@example.com' }]);
    expect(m.bcc).toEqual([]);
    expect(m.preview).toBe('Hello team, see attached.');
    expect(m.attachments).toEqual([{ id: '0', name: 'notes.txt', contentType: 'text/plain', size: 15 }]);
  });

  it('returns attachment content and 404s for an unknown attachment, message or id', async () => {
    client.fetchOne.mockResolvedValue({ uid: 9, flags: new Set(), size: 10, source: RAW });
    const a = await provider.getAttachment(msgId('INBOX', 9), '0');
    expect(a.name).toBe('notes.txt');
    expect(a.content.toString()).toBe('attachment body');
    await expect(provider.getAttachment(msgId('INBOX', 9), '5')).rejects.toBeInstanceOf(NotFoundException);
    client.fetchOne.mockResolvedValueOnce(null);
    await expect(provider.getMessage(msgId('INBOX', 9))).rejects.toBeInstanceOf(NotFoundException);
    await expect(provider.getMessage(b64('INBOX\nnope'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(provider.getMessage(b64('INBOX\n0'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to open a message over 25 MB', async () => {
    client.fetchOne.mockResolvedValueOnce({ uid: 9, size: 26 * 1024 * 1024, source: RAW });
    await expect(provider.getMessage(msgId('INBOX', 9))).rejects.toThrow('too large');
  });

  it('adds and removes the Seen and Flagged flags by UID', async () => {
    const id = msgId('Work', 12);
    await provider.setRead(id, true);
    await provider.setRead(id, false);
    await provider.setStarred(id, true);
    await provider.setStarred(id, false);
    expect(client.getMailboxLock).toHaveBeenCalledWith('Work');
    expect(client.messageFlagsAdd.mock.calls).toEqual([['12', ['\\Seen'], { uid: true }], ['12', ['\\Flagged'], { uid: true }]]);
    expect(client.messageFlagsRemove.mock.calls).toEqual([['12', ['\\Seen'], { uid: true }], ['12', ['\\Flagged'], { uid: true }]]);
  });

  it('archives and trashes by moving to the folder with that role, or explains when there is none', async () => {
    client.list.mockResolvedValue([{ path: 'INBOX', name: 'Inbox' }, { path: 'Deleted', name: 'Deleted', specialUse: '\\Trash' }]);
    await provider.trash(msgId('INBOX', 3));
    expect(client.messageMove).toHaveBeenCalledWith('3', 'Deleted', { uid: true });
    await expect(provider.archive(msgId('INBOX', 3))).rejects.toThrow('This mailbox has no Archive folder.');
  });

  it('sends via SMTP with STARTTLS on 587, threading a reply to the original Message-ID', async () => {
    const sendMail = jest.fn(async () => undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail, verify: jest.fn() });
    client.fetchOne.mockResolvedValueOnce({ uid: 9, envelope: { messageId: '<orig@example.com>' } });
    await provider.send({ to: ['a@x.com'], cc: ['c@x.com'], bcc: ['b@x.com'], subject: 'Re: Site visit', bodyText: 'Thanks', attachments: [{ filename: 'f.txt', contentType: 'text/plain', content: Buffer.from('hi') }], inReplyTo: { messageId: msgId('INBOX', 9), mode: 'reply' } });
    expect(resolve).toHaveBeenCalledWith('smtp.example.com', 587, ALLOWED_SMTP_PORTS);
    expect((nodemailer.createTransport as jest.Mock).mock.calls[0][0]).toMatchObject({ host: '203.0.113.7', port: 587, secure: false, requireTLS: true, tls: { servername: 'smtp.example.com' } });
    const arg = (sendMail.mock.calls[0] as unknown[])[0] as { envelope: unknown; raw: Buffer };
    expect(arg.envelope).toEqual({ from: 'moe@example.com', to: ['a@x.com', 'c@x.com', 'b@x.com'] });
    const raw = arg.raw.toString();
    expect(raw).toContain('In-Reply-To: <orig@example.com>');
    expect(raw).toContain('Subject: Re: Site visit');
    expect(raw).not.toMatch(/^Bcc:/m);
  });

  it('does not add threading headers to a forward', async () => {
    const sendMail = jest.fn(async () => undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    client.fetchOne.mockResolvedValueOnce({ uid: 9, envelope: { messageId: '<orig@example.com>' } });
    await provider.send({ to: ['a@x.com'], cc: [], bcc: [], subject: 'Fwd', bodyText: 'fyi', attachments: [], inReplyTo: { messageId: msgId('INBOX', 9), mode: 'forward' } });
    expect(((sendMail.mock.calls[0] as unknown[])[0] as { raw: Buffer }).raw.toString()).not.toContain('In-Reply-To');
  });

  it('verifies both IMAP and SMTP sign-ins', async () => {
    const verify = jest.fn(async () => true);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ verify });
    provider = new ImapMailProvider({ ...cfg, smtpPort: 465 }, 'moe@example.com', 'pw', resolve);
    await provider.verifyAll();
    expect(client.list).toHaveBeenCalled();
    expect(verify).toHaveBeenCalled();
    expect((nodemailer.createTransport as jest.Mock).mock.calls[0][0]).toMatchObject({ secure: true, requireTLS: false });
  });

  it('saves a draft to the Drafts folder flagged as draft and seen', async () => {
    client.list.mockResolvedValue([{ path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts' }]);
    client.append.mockResolvedValueOnce({ uid: 77 });
    const res = await provider.saveDraft({ to: ['a@x.com'], cc: [], bcc: [], subject: 'Draft', bodyText: 'x', attachments: [] });
    expect(client.append).toHaveBeenCalledWith('Drafts', expect.any(Buffer), ['\\Draft', '\\Seen']);
    expect(res).toEqual({ draftId: msgId('Drafts', 77) });
    client.append.mockResolvedValueOnce(false);
    expect(await provider.saveDraft({ to: [], cc: [], bcc: [], subject: '', bodyText: '', attachments: [] })).toEqual({ draftId: '' });
    client.list.mockResolvedValue([]);
    await expect(provider.saveDraft({ to: [], cc: [], bcc: [], subject: '', bodyText: '', attachments: [] })).rejects.toThrow('This mailbox has no Drafts folder.');
  });
});
