/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MailIntakeService } from './mail-intake.service';
import { sha256, tokenMatches, type IntakeConnection } from './mail-intake.repository';
import type { MailIntakeAddress, MailIntakeItem } from './mail-intake.types';
import { FakeOpenInbox, oiMessage } from './openinbox/fake-openinbox';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const FILER = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'a'.repeat(64);

/** In-memory stand-in for MailIntakeRepository (the SQL itself is covered by the migration and DB specs). */
class MemoryRepo {
  connection: IntakeConnection | null = null;
  addresses: MailIntakeAddress[] = [];
  items: MailIntakeItem[] = [];
  rfiNumbers = new Map<string, string>();
  snagNumbers = new Map<string, string>();
  roleUsers: string[] = [];
  getConnection = jest.fn(async () => this.connection);
  saveConnection = jest.fn(async (_c: string, _u: string, c: any) => { this.connection = { id: 'c1', companyId: COMPANY, baseUrl: c.baseUrl, apiKey: c.apiKey, webhookTokenHash: c.webhookTokenHash, syncCursor: c.cursor, lastSyncAt: null, lastErrorCode: null }; });
  deleteConnection = jest.fn(async () => true);
  recordSync = jest.fn(async (_c: string, cursor: string | null, code: string | null) => { if (this.connection) { if (cursor) this.connection.syncCursor = cursor; this.connection.lastErrorCode = code; } });
  listAddresses = jest.fn(async () => this.addresses);
  getAddress = jest.fn(async (_c: string, id: string) => this.addresses.find((a) => a.id === id) ?? null);
  createAddress = jest.fn(async () => 'new-id');
  projectAndUserInCompany = jest.fn(async () => ({ project: true, user: true }));
  claimMessage = jest.fn(async (_c: string, m: any) => {
    if (this.items.some((i) => i.openinboxMessageId === m.messageId)) return null;
    const id = `item-${this.items.length + 1}`;
    this.items.push({ id, addressId: null, projectId: null, openinboxMessageId: m.messageId, openinboxThreadId: m.threadId, fromAddress: m.fromAddress, fromName: m.fromName, subject: m.subject, receivedAt: m.receivedAt.toISOString(), target: null, status: 'processing', resourceType: null, resourceId: null, parentItemId: null, files: [], bodyText: null, errorCode: null, createdAt: new Date().toISOString() });
    return id;
  });
  finishItem = jest.fn(async (_c: string, id: string, f: any) => { Object.assign(this.items.find((i) => i.id === id)!, { addressId: null, projectId: null, target: null, resourceType: null, resourceId: null, parentItemId: null, files: [], ...f }); });
  findThreadParent = jest.fn(async (_c: string, threadId: number, projectId: string, excludeId: string) =>
    this.items.find((i) => i.openinboxThreadId === threadId && i.projectId === projectId && i.id !== excludeId && !i.parentItemId && ['filed', 'pending_review', 'registered'].includes(i.status)) ?? null);
  findRfiByNumber = jest.fn(async (_c: string, _p: string, n: string) => this.rfiNumbers.get(n) ?? null);
  findSnagByNumber = jest.fn(async (_c: string, _p: string, n: string) => this.snagNumbers.get(n) ?? null);
  usersWithRole = jest.fn(async () => this.roleUsers);
  listItems = jest.fn(async () => this.items);
  getItem = jest.fn(async (_c: string, id: string) => this.items.find((i) => i.id === id) ?? null);
  updateItemFiles = jest.fn(async (_c: string, id: string, files: any, status: any) => { Object.assign(this.items.find((i) => i.id === id)!, { files, status }); });
}

function setup() {
  const repo = new MemoryRepo();
  const oi = new FakeOpenInbox();
  const storage = { generateKey: jest.fn((c: string, p: string, folder: string, name: string) => `${c}/${p}/${folder}/k-${name}`), upload: jest.fn(async () => undefined) };
  const notifications = { create: jest.fn(async () => undefined) };
  const rfis = {
    create: jest.fn(async () => ({ id: 'rfi-1', rfiNumber: 'YBV-M4-RFI-MEP-0001' })),
    addAttachment: jest.fn(async () => ({})),
    addComment: jest.fn(async () => ({ id: 'comment-1' })),
  };
  const snags = { create: jest.fn(async () => ({ id: 'snag-1', snagNumber: 'YBV-SNAG-0001' })), addAttachment: jest.fn(async () => ({})), addActivity: jest.fn(async () => ({})) };
  const drawings = { registerDrawing: jest.fn(async () => ({ id: 'drawing-1' })) };
  const svc = new MailIntakeService(repo as any, storage as any, notifications as any, rfis as any, rfis as any, rfis as any, snags as any, drawings as any);
  svc.transport = oi.transport;
  repo.connection = { id: 'c1', companyId: COMPANY, baseUrl: 'https://mail.m4os.com', apiKey: oi.key, webhookTokenHash: sha256(TOKEN), syncCursor: '0', lastSyncAt: null, lastErrorCode: null };
  repo.addresses = [
    { id: 'rfi-addr', projectId: PROJECT, address: 'ybv-rfi@m4os.com', target: 'rfi', documentCategory: null, rfiDiscipline: 'mechanical', fileAsUserId: FILER, alertRole: 'bim_coordinator', allowedSenderDomains: [], isActive: true },
    { id: 'doc-addr', projectId: PROJECT, address: 'ybv-docs@m4os.com', target: 'document', documentCategory: 'SITE_DRAWING', rfiDiscipline: null, fileAsUserId: FILER, alertRole: null, allowedSenderDomains: ['sub.ae'], isActive: true },
    { id: 'snag-addr', projectId: PROJECT, address: 'snags@m4os.com', target: 'snag', documentCategory: null, rfiDiscipline: null, fileAsUserId: FILER, alertRole: null, allowedSenderDomains: [], isActive: true },
  ];
  return { repo, oi, storage, notifications, rfis, snags, drawings, svc };
}

describe('MailIntakeService', () => {
  describe('webhook', () => {
    it('starts a sync only for the right token, compared in constant time', async () => {
      const { svc } = setup();
      const sync = jest.spyOn(svc, 'sync').mockResolvedValue({ checked: 0, filed: 0, skipped: 0, failed: 0 });
      await expect(svc.acceptWebhook(COMPANY, 'b'.repeat(64))).resolves.toBe(false);
      await expect(svc.acceptWebhook(COMPANY, 'short')).resolves.toBe(false);
      await expect(svc.acceptWebhook('not-a-uuid', TOKEN)).resolves.toBe(false);
      expect(sync).not.toHaveBeenCalled();
      await expect(svc.acceptWebhook(COMPANY, TOKEN)).resolves.toBe(true);
      expect(sync).toHaveBeenCalledWith(COMPANY);
    });

    it('token check rejects malformed stored hashes', () => {
      expect(tokenMatches(TOKEN, sha256(TOKEN))).toBe(true);
      expect(tokenMatches(TOKEN, 'nothex')).toBe(false);
      expect(tokenMatches('', sha256(''))).toBe(false);
    });
  });

  describe('connect', () => {
    it('checks the key, stores it, starts polling from now and returns the token once', async () => {
      const { svc, repo, oi } = setup();
      oi.messages.push(oiMessage(), oiMessage());
      const r = await svc.connect(COMPANY, FILER, { baseUrl: 'https://mail.m4os.com/', apiKey: ` ${oi.key} ` });
      expect(r.webhookToken).toMatch(/^[0-9a-f]{64}$/);
      expect(r.webhookPath).toBe(`/mail-intake/openinbox/${COMPANY}/${r.webhookToken}`);
      expect(repo.saveConnection).toHaveBeenCalledWith(COMPANY, FILER, { baseUrl: 'https://mail.m4os.com', apiKey: oi.key, webhookTokenHash: sha256(r.webhookToken), cursor: '2' });
    });

    it('refuses a key without read, a refused key and a private address', async () => {
      const { svc, oi } = setup();
      oi.scopes = ['send'];
      await expect(svc.connect(COMPANY, FILER, { baseUrl: 'https://mail.m4os.com', apiKey: oi.key })).rejects.toThrow('read permission');
      await expect(svc.connect(COMPANY, FILER, { baseUrl: 'https://mail.m4os.com', apiKey: 'oik_wrong' })).rejects.toThrow('did not accept');
      await expect(svc.connect(COMPANY, FILER, { baseUrl: 'https://192.168.1.10', apiKey: oi.key })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('sync', () => {
    it('files a new RFI with its PDF, as the configured user, and alerts the role', async () => {
      const { svc, repo, oi, rfis, notifications, storage } = setup();
      oi.attachments.set(1, { content: Buffer.from('%PDF'), contentType: 'application/pdf', filename: 'sketch.pdf' });
      oi.messages.push(oiMessage({ id: 1, subject: 'Sleeve clash at C4', attachments: [{ id: 1, filename: 'sketch.pdf', contentType: 'application/pdf', size: 4, inline: false, contentId: null, stored: true }] }));
      repo.roleUsers = ['bim-1', 'bim-2'];
      const r = await svc.sync(COMPANY);
      expect(r).toEqual({ checked: 1, filed: 1, skipped: 0, failed: 0 });
      expect(rfis.create).toHaveBeenCalledWith(COMPANY, PROJECT, FILER, expect.objectContaining({
        subject: 'Sleeve clash at C4', discipline: 'mechanical', origin: 'email', originReference: '<m1@pmc.ae>',
        question: expect.stringMatching(/Please advise the sleeve size[\s\S]*Received by email from Consultant <eng@pmc.ae>/),
      }));
      expect(storage.upload).toHaveBeenCalledWith(`${COMPANY}/${PROJECT}/rfi-attachments/k-sketch.pdf`, Buffer.from('%PDF'), 'application/pdf');
      expect(rfis.addAttachment).toHaveBeenCalledWith(COMPANY, PROJECT, 'rfi-1', FILER, expect.objectContaining({ filename: 'sketch.pdf', kind: 'query' }));
      expect(repo.items[0]).toMatchObject({ status: 'filed', target: 'rfi', resourceType: 'rfi', resourceId: 'rfi-1', fromAddress: 'eng@pmc.ae' });
      expect(notifications.create).toHaveBeenCalledTimes(2);
      expect(notifications.create).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ userId: 'bim-1', resourceType: 'rfi', resourceId: 'rfi-1', projectId: PROJECT, category: 'rfi' }));
      expect(repo.connection!.syncCursor).toBe('1');
    });

    it('files each message once, even when the webhook arrives twice', async () => {
      const { svc, repo, oi, rfis } = setup();
      oi.messages.push(oiMessage({ id: 1 }));
      await svc.sync(COMPANY);
      repo.connection!.syncCursor = '0'; // a crash before the cursor moved: the page is read again
      await svc.sync(COMPANY);
      expect(rfis.create).toHaveBeenCalledTimes(1);
    });

    it('runs one sync at a time per company', async () => {
      const { svc, oi } = setup();
      oi.messages.push(oiMessage({ id: 1 }));
      const [a, b] = [svc.sync(COMPANY), svc.sync(COMPANY)];
      expect(a).toBe(b);
      await a;
    });

    it('opens a snag with the inline site photo, and keeps the sender', async () => {
      const { svc, repo, oi, snags } = setup();
      oi.attachments.set(2, { content: Buffer.from('jpg'), contentType: 'image/jpeg', filename: 'IMG_0001.jpg' });
      oi.messages.push(oiMessage({ id: 1, to: [{ address: 'snags@m4os.com' }], from: { name: 'Foreman', address: 'foreman@gmail.com' }, subject: 'Leak at villa 12', text: 'Water under sink',
        attachments: [{ id: 2, filename: 'IMG_0001.jpg', contentType: 'image/jpeg', size: 3, inline: true, contentId: 'c1', stored: true }] }));
      await svc.sync(COMPANY);
      expect(snags.create).toHaveBeenCalledWith(COMPANY, PROJECT, FILER, expect.objectContaining({ title: 'Leak at villa 12', description: expect.stringContaining('Water under sink') }));
      expect(snags.addAttachment).toHaveBeenCalledWith(COMPANY, PROJECT, 'snag-1', FILER, expect.objectContaining({ filename: 'IMG_0001.jpg' }));
      expect(repo.items[0]).toMatchObject({ status: 'filed', resourceType: 'snag_item', fromAddress: 'foreman@gmail.com' });
    });

    it('puts submitted drawings in the review queue, with skipped files reported, and registers nothing by itself', async () => {
      const { svc, repo, oi, drawings, notifications } = setup();
      oi.attachments.set(3, { content: Buffer.from('%PDF'), contentType: 'application/pdf', filename: 'YBV-SD-MEP-0012_Rev B.pdf' });
      oi.messages.push(oiMessage({ id: 1, to: [{ address: 'ybv-docs@m4os.com' }], from: { name: 'Sub', address: 'dc@sub.ae' }, subject: 'Shop drawings L1', attachments: [
        { id: 3, filename: 'YBV-SD-MEP-0012_Rev B.pdf', contentType: 'application/pdf', size: 4, inline: false, contentId: null, stored: true },
        { id: 4, filename: 'model.dwg', contentType: 'application/acad', size: 4, inline: false, contentId: null, stored: true },
        { id: 5, filename: 'big.pdf', contentType: 'application/pdf', size: 3_000_000, inline: false, contentId: null, stored: false },
      ] }));
      await svc.sync(COMPANY);
      expect(drawings.registerDrawing).not.toHaveBeenCalled();
      const item = repo.items[0];
      expect(item).toMatchObject({ status: 'pending_review', target: 'document', projectId: PROJECT });
      expect(item.files.map((f) => [f.name, f.skippedReason])).toEqual([['YBV-SD-MEP-0012_Rev B.pdf', null], ['model.dwg', 'type'], ['big.pdf', 'not_stored']]);
      expect(item.files[0].storageKey).toBe(`${COMPANY}/${PROJECT}/documents/k-YBV-SD-MEP-0012_Rev B.pdf`);
      expect(notifications.create).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ userId: FILER, title: expect.stringContaining('pending engineering review') }));
      expect(svc.suggestions(item)).toEqual([{ drawingNumber: 'YBV-SD-MEP-0012', revisionNumber: 'B', drawingTitle: 'Shop drawings L1' }, null, null]);
    });

    it('refuses senders outside the allow-list and leaves mail for unknown addresses alone', async () => {
      const { svc, repo, oi, rfis } = setup();
      oi.messages.push(
        oiMessage({ id: 1, to: [{ address: 'ybv-docs@m4os.com' }], from: { address: 'x@attacker.io' } }),
        oiMessage({ id: 2, to: [{ address: 'info@m4os.com' }] }),
      );
      const r = await svc.sync(COMPANY);
      expect(r).toMatchObject({ checked: 2, skipped: 2 });
      expect(repo.items.map((i) => i.status)).toEqual(['rejected_sender', 'no_address']);
      expect(rfis.create).not.toHaveBeenCalled();
    });

    it('attaches a reply in the same conversation to the RFI as a comment, with its files', async () => {
      const { svc, repo, oi, rfis } = setup();
      oi.messages.push(oiMessage({ id: 1, threadId: 50 }));
      await svc.sync(COMPANY);
      oi.attachments.set(9, { content: Buffer.from('%PDF'), contentType: 'application/pdf', filename: 'answer.pdf' });
      oi.messages.push(oiMessage({ id: 2, threadId: 50, subject: 'Re: Sleeve clash at grid C4', text: 'Use 150 mm sleeve.', attachments: [{ id: 9, filename: 'answer.pdf', contentType: 'application/pdf', size: 4, inline: false, contentId: null, stored: true }] }));
      await svc.sync(COMPANY);
      expect(rfis.create).toHaveBeenCalledTimes(1);
      expect(rfis.addComment).toHaveBeenCalledWith(COMPANY, PROJECT, 'rfi-1', FILER, { body: expect.stringContaining('Use 150 mm sleeve.') });
      expect(rfis.addAttachment).toHaveBeenLastCalledWith(COMPANY, PROJECT, 'rfi-1', FILER, expect.objectContaining({ kind: 'comment', commentId: 'comment-1' }));
      expect(repo.items[1]).toMatchObject({ status: 'reply_attached', parentItemId: repo.items[0].id, resourceId: 'rfi-1' });
    });

    it('attaches a reply that quotes an RFI or snag number in its subject', async () => {
      const { svc, repo, oi, rfis, snags } = setup();
      repo.rfiNumbers.set('YBV-M4-RFI-MEP-0007', 'rfi-7');
      repo.snagNumbers.set('YBV-SNAG-0003', 'snag-3');
      oi.messages.push(
        oiMessage({ id: 1, subject: 'RE: YBV-M4-RFI-MEP-0007 sleeve size' }),
        oiMessage({ id: 2, to: [{ address: 'snags@m4os.com' }], subject: 'Re: YBV-SNAG-0003 fixed', text: 'Done' }),
        oiMessage({ id: 3, subject: 'YBV-M4-RFI-MEP-0007 not a reply' }),
      );
      await svc.sync(COMPANY);
      expect(rfis.addComment).toHaveBeenCalledWith(COMPANY, PROJECT, 'rfi-7', FILER, expect.anything());
      expect(snags.addActivity).toHaveBeenCalledWith(COMPANY, PROJECT, 'snag-3', FILER, { activityType: 'comment', content: expect.stringContaining('Done') });
      expect(rfis.create).toHaveBeenCalledTimes(1); // message 3 is a new RFI
    });

    it('keeps consultant comments on an emailed submission with that submission', async () => {
      const { svc, repo, oi } = setup();
      oi.messages.push(oiMessage({ id: 1, threadId: 70, to: [{ address: 'ybv-docs@m4os.com' }], from: { address: 'dc@sub.ae' }, subject: 'Shop drawings L1' }));
      await svc.sync(COMPANY);
      oi.messages.push(oiMessage({ id: 2, threadId: 70, to: [{ address: 'ybv-docs@m4os.com' }], from: { address: 'pmc@sub.ae' }, subject: 'Re: Shop drawings L1', text: 'Code B, see comments' }));
      await svc.sync(COMPANY);
      expect(repo.items[1]).toMatchObject({ status: 'reply_attached', parentItemId: repo.items[0].id, target: 'document' });
      expect(repo.items[0].status).toBe('pending_review');
    });

    it('records a failure on the item and carries on with the next message', async () => {
      const { svc, repo, oi, rfis } = setup();
      oi.messages.push(oiMessage({ id: 1 }), oiMessage({ id: 2 }));
      rfis.create.mockRejectedValueOnce(new Error('db down'));
      const r = await svc.sync(COMPANY);
      expect(r).toMatchObject({ checked: 2, filed: 1, failed: 1 });
      expect(repo.items[0]).toMatchObject({ status: 'failed', errorCode: 'filing_failed', addressId: 'rfi-addr' });
    });

    it('records the error and keeps the cursor when OpenInbox refuses the key', async () => {
      const { svc, repo, oi } = setup();
      oi.key = 'rotated';
      await expect(svc.sync(COMPANY)).rejects.toMatchObject({ status: 401 });
      expect(repo.recordSync).toHaveBeenLastCalledWith(COMPANY, null, 'http_401');
      expect(repo.connection!.syncCursor).toBe('0');
    });

    it('needs a connection', async () => {
      const { svc, repo } = setup();
      repo.connection = null;
      await expect(svc.sync(COMPANY)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('documents review queue', () => {
    async function pending() {
      const s = setup();
      s.oi.attachments.set(3, { content: Buffer.from('%PDF'), contentType: 'application/pdf', filename: 'A.pdf' });
      s.oi.attachments.set(4, { content: Buffer.from('%PDF'), contentType: 'application/pdf', filename: 'B.pdf' });
      s.oi.messages.push(oiMessage({ id: 1, to: [{ address: 'ybv-docs@m4os.com' }], from: { address: 'dc@sub.ae' }, attachments: [
        { id: 3, filename: 'A.pdf', contentType: 'application/pdf', size: 4, inline: false, contentId: null, stored: true },
        { id: 4, filename: 'B.pdf', contentType: 'application/pdf', size: 4, inline: false, contentId: null, stored: true },
      ] }));
      await s.svc.sync(COMPANY);
      return s;
    }

    it('registers a file in the Documents Hub as Under Review, with the mail date as issue date', async () => {
      const { svc, repo, drawings } = await pending();
      const item = repo.items[0];
      await svc.registerFile(COMPANY, 'reviewer', item.id, 0, { drawingNumber: 'YBV-SD-1', drawingTitle: 'Level 1', revisionNumber: 'B' });
      expect(drawings.registerDrawing).toHaveBeenCalledWith(COMPANY, PROJECT, 'reviewer', expect.objectContaining({
        drawingNumber: 'YBV-SD-1', revisionNumber: 'B', workflowStatus: 'UNDER_REVIEW', documentCategory: 'SITE_DRAWING', storageKey: item.files[0].storageKey,
        issueDate: new Date(1767000001000).toISOString(),
      }));
      expect(repo.items[0].status).toBe('pending_review');
      await expect(svc.registerFile(COMPANY, 'reviewer', item.id, 0, { drawingNumber: 'x', drawingTitle: 'x', revisionNumber: 'x' })).rejects.toThrow('already registered');
      await svc.dismissFile(COMPANY, item.id, 1);
      expect(repo.items[0].status).toBe('registered');
    });

    it('refuses unknown items and files', async () => {
      const { svc, repo } = await pending();
      await expect(svc.registerFile(COMPANY, 'r', 'nope', 0, { drawingNumber: 'x', drawingTitle: 'x', revisionNumber: 'x' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.registerFile(COMPANY, 'r', repo.items[0].id, 9, { drawingNumber: 'x', drawingTitle: 'x', revisionNumber: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('addresses', () => {
    it('validates the project, user, category and sender domains', async () => {
      const { svc, repo } = setup();
      const base = { projectId: PROJECT, address: 'YBV-RFI@m4os.com', target: 'rfi' as const, fileAsUserId: FILER };
      await svc.addAddress(COMPANY, FILER, { ...base, allowedSenderDomains: ['@PMC.ae '] });
      expect(repo.createAddress).toHaveBeenCalledWith(COMPANY, FILER, expect.objectContaining({ address: 'ybv-rfi@m4os.com', rfiDiscipline: 'other', allowedSenderDomains: ['pmc.ae'], documentCategory: null }));
      await expect(svc.addAddress(COMPANY, FILER, { ...base, target: 'document' })).rejects.toThrow('Documents Hub category');
      await expect(svc.addAddress(COMPANY, FILER, { ...base, allowedSenderDomains: ['not a domain'] })).rejects.toThrow('example.com');
      repo.projectAndUserInCompany.mockResolvedValueOnce({ project: false, user: true });
      await expect(svc.addAddress(COMPANY, FILER, base)).rejects.toThrow('not in your company');
      repo.createAddress.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }));
      await expect(svc.addAddress(COMPANY, FILER, base)).rejects.toThrow('already set up');
    });
  });
});
