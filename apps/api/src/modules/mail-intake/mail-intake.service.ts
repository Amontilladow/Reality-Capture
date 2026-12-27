import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { allowedUploadExtensions, isDocumentCategory, RFI_DISCIPLINES, type DocumentCategory, type RfiDiscipline } from '@engineeringos/types';
import { StorageService } from '../storage/storage.service';
import { NotificationsService, type NotificationCategory } from '../notifications/notifications.service';
import { RfisService } from '../rfis/rfis.service';
import { RfiAttachmentsService } from '../rfis/rfi-attachments.service';
import { RfiCommentsService } from '../rfis/rfi-comments.service';
import { SnaggingService } from '../snagging/snagging.service';
import { SiteDrawingsService } from '../site-drawings/site-drawings.service';
import { ATTACHMENT_ALLOWED_EXTENSIONS, ATTACHMENT_MAX_SIZE } from '../../common/constants/attachment-limits';
import { errorMessage } from '../../common/exceptions/error-message';
import { SsrfBlockedError } from '../../common/net/ssrf-guard';
import { HttpRequestError } from '../../common/http/request-json';
import { MailIntakeRepository, sha256, tokenMatches, type IntakeConnection } from './mail-intake.repository';
import { OpenInboxClient, OI_MAX_ATTACHMENT_BYTES, normaliseOpenInboxBaseUrl, type OiMessage, type OiMessageListItem, type Transport } from './openinbox/openinbox.client';
import {
  cleanSubject, decideFiles, isReplySubject, matchIntakeAddress, plainBody, referencedNumber, senderAllowed, suggestDrawingFields, type FileRule,
} from './mail-intake.routing';
import type { MailIntakeAddress, MailIntakeConnectionPublic, MailIntakeFile, MailIntakeItem, MailIntakeTarget } from './mail-intake.types';

/** Messages handled per sync; a webhook or the next sync picks up the rest from the stored cursor. */
const BATCH = 25;
const MAX_PAGES = 4;
const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024; // OpenInbox's own per-attachment limit

export function webhookPath(companyId: string): string {
  return `/mail-intake/openinbox/${companyId}/<token>`;
}

export interface RegisterFileInput {
  drawingNumber: string; drawingTitle: string; revisionNumber: string;
  contractorId?: string; submissionType?: string; discipline?: string;
}

@Injectable()
export class MailIntakeService {
  private readonly log = new Logger(MailIntakeService.name);
  /** One sync at a time per company in this process; the per-message claim makes concurrent processes safe too. */
  private readonly running = new Map<string, Promise<SyncResult>>();
  /** Test seam: replaces the SSRF-guarded HTTPS transport. */
  transport?: Transport;

  constructor(
    private readonly repo: MailIntakeRepository,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly rfis: RfisService,
    private readonly rfiAttachments: RfiAttachmentsService,
    private readonly rfiComments: RfiCommentsService,
    private readonly snags: SnaggingService,
    private readonly drawings: SiteDrawingsService,
  ) {}

  private client(c: Pick<IntakeConnection, 'baseUrl' | 'apiKey'>): OpenInboxClient {
    return new OpenInboxClient(c.baseUrl, c.apiKey, this.transport);
  }

  // ── Connection (super admin) ─────────────────────────────────────────────────────────────────

  async getConnection(companyId: string): Promise<MailIntakeConnectionPublic | null> {
    const c = await this.repo.getConnection(companyId);
    return c ? { baseUrl: c.baseUrl, lastSyncAt: c.lastSyncAt, lastErrorCode: c.lastErrorCode, webhookPath: webhookPath(companyId) } : null;
  }

  /**
   * Checks the key against the instance (it must be able to read), stores it encrypted, and returns a new webhook
   * token, shown once. Polling starts from now: mail received before the connection is never filed.
   */
  async connect(companyId: string, userId: string, input: { baseUrl: string; apiKey: string }): Promise<{ webhookPath: string; webhookToken: string }> {
    let baseUrl: string;
    try { baseUrl = normaliseOpenInboxBaseUrl(input.baseUrl); } catch (e) {
      throw new BadRequestException(e instanceof SsrfBlockedError ? e.message : 'The OpenInbox address is not valid.');
    }
    const client = this.client({ baseUrl, apiKey: input.apiKey.trim() });
    let cursor: string;
    try {
      const me = await client.me();
      if (!me.key?.scopes?.includes('read')) throw new BadRequestException('This API key needs the read permission.');
      cursor = (await client.listNewMessages({ since: Date.now(), limit: 1 })).nextCursor;
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException(this.connectError(e));
    }
    const token = randomBytes(32).toString('hex');
    await this.repo.saveConnection(companyId, userId, { baseUrl, apiKey: input.apiKey.trim(), webhookTokenHash: sha256(token), cursor });
    return { webhookPath: webhookPath(companyId).replace('<token>', token), webhookToken: token };
  }

  private connectError(e: unknown): string {
    if (e instanceof HttpRequestError && e.status === 401) return 'OpenInbox did not accept this API key.';
    if (e instanceof HttpRequestError && e.status === 403) return 'This API key is not allowed to read mail.';
    if (e instanceof SsrfBlockedError) return `The OpenInbox address is not allowed: ${e.message}.`;
    this.log.warn(`OpenInbox connection check failed: ${e instanceof HttpRequestError ? `HTTP ${e.status}` : (e as { code?: string }).code ?? (e as Error).name}`);
    return 'Could not reach OpenInbox at that address.';
  }

  async disconnect(companyId: string): Promise<boolean> { return this.repo.deleteConnection(companyId); }

  // ── Addresses (super admin) ──────────────────────────────────────────────────────────────────

  listAddresses(companyId: string) { return this.repo.listAddresses(companyId); }

  async addAddress(companyId: string, userId: string, a: {
    projectId: string; address: string; target: MailIntakeTarget; documentCategory?: string; rfiDiscipline?: string;
    fileAsUserId: string; alertRole?: string; allowedSenderDomains?: string[];
  }): Promise<string> {
    const checks = await this.repo.projectAndUserInCompany(companyId, a.projectId, a.fileAsUserId);
    if (!checks.project) throw new BadRequestException('That project is not in your company.');
    if (!checks.user) throw new BadRequestException('The person items are filed as must be an active user of your company.');
    if (a.target === 'document' && !(a.documentCategory && isDocumentCategory(a.documentCategory))) throw new BadRequestException('Choose the Documents Hub category for this address.');
    if (a.target === 'rfi' && a.rfiDiscipline && !RFI_DISCIPLINES.includes(a.rfiDiscipline as RfiDiscipline)) throw new BadRequestException('Unknown RFI discipline.');
    const domains = (a.allowedSenderDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    if (domains.some((d) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d))) throw new BadRequestException('Allowed sender domains must look like example.com.');
    try {
      return await this.repo.createAddress(companyId, userId, {
        projectId: a.projectId, address: a.address.trim().toLowerCase(), target: a.target,
        documentCategory: a.target === 'document' ? a.documentCategory! : null,
        rfiDiscipline: a.target === 'rfi' ? (a.rfiDiscipline ?? 'other') : null,
        fileAsUserId: a.fileAsUserId, alertRole: a.alertRole?.trim() || null, allowedSenderDomains: domains,
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new BadRequestException('That address is already set up.');
      throw e;
    }
  }

  setAddressActive(companyId: string, id: string, isActive: boolean) { return this.repo.setAddressActive(companyId, id, isActive); }
  deleteAddress(companyId: string, id: string) { return this.repo.deleteAddress(companyId, id); }

  listItems(companyId: string, status?: MailIntakeItem['status']) { return this.repo.listItems(companyId, { status, limit: 100 }); }

  // ── Webhook + sync ───────────────────────────────────────────────────────────────────────────

  /**
   * OpenInbox's JSON webhook carries only a summary (to, from, subject, snippet) and no signature, so its body is
   * never trusted or filed: a valid token only starts a sync, which reads the mail itself through the Inbox API with
   * the stored key. A forged call can at most make M4OS check for new mail.
   */
  async acceptWebhook(companyId: string, token: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(companyId) || !/^[0-9a-f]{64}$/.test(token)) return false;
    const c = await this.repo.getConnection(companyId);
    if (!c || !tokenMatches(token, c.webhookTokenHash)) return false;
    void this.sync(companyId).catch((e) => this.log.warn(`mail intake sync failed company=${companyId}: ${errorMessage(e)}`));
    return true;
  }

  sync(companyId: string): Promise<SyncResult> {
    const current = this.running.get(companyId);
    if (current) return current;
    const p = this.runSync(companyId).finally(() => this.running.delete(companyId));
    this.running.set(companyId, p);
    return p;
  }

  private async runSync(companyId: string): Promise<SyncResult> {
    const c = await this.repo.getConnection(companyId);
    if (!c) throw new NotFoundException('OpenInbox is not connected.');
    const client = this.client(c);
    const result: SyncResult = { checked: 0, filed: 0, skipped: 0, failed: 0 };
    let cursor = c.syncCursor;
    try {
      const addresses = await this.repo.listAddresses(companyId);
      for (let page = 0; page < MAX_PAGES; page++) {
        const { messages, nextCursor } = await client.listNewMessages({ cursor, since: cursor ? undefined : Date.now(), limit: BATCH });
        for (const m of messages) {
          result.checked += 1;
          const outcome = await this.processMessage(companyId, client, addresses, m);
          result[outcome] += 1;
        }
        cursor = nextCursor;
        // The cursor moves only after every message of the page was claimed, so a crash re-reads the page and
        // the claim (unique per message) stops anything being filed twice.
        await this.repo.recordSync(companyId, cursor, null);
        if (messages.length < BATCH) break;
      }
    } catch (e) {
      const code = e instanceof HttpRequestError ? `http_${e.status}` : e instanceof SsrfBlockedError ? 'address_blocked' : 'sync_failed';
      await this.repo.recordSync(companyId, null, code).catch(() => undefined);
      throw e;
    }
    return result;
  }

  /**
   * Files one received message. Once the message is claimed it never throws: a filing failure is recorded
   * on its item and returns 'failed'. A failure of the claim itself (a database error) does propagate, on
   * purpose: it stops runSync() before the cursor moves, so the page is read again on the next sync. Caught
   * here, the message would have no item to record the failure on and the cursor would move past it.
   */
  async processMessage(companyId: string, client: OpenInboxClient, addresses: MailIntakeAddress[], m: OiMessageListItem): Promise<'filed' | 'skipped' | 'failed'> {
    if (m.direction !== 'in' || m.folder === 'spam' || m.folder === 'trash') return 'skipped';
    const itemId = await this.repo.claimMessage(companyId, {
      messageId: m.id, threadId: m.threadId ?? null, fromAddress: m.from?.address ?? '', fromName: m.from?.name || null,
      subject: m.subject ?? '', receivedAt: new Date(m.receivedAt || m.sentAt || Date.now()),
    });
    if (!itemId) return 'skipped';
    let address: MailIntakeAddress | null = null;
    try {
      const full = await client.getMessage(m.id);
      address = matchIntakeAddress(addresses, { to: full.to ?? m.to, cc: full.cc ?? m.cc, deliveredTo: full.deliveredTo ?? null });
      if (!address) { await this.repo.finishItem(companyId, itemId, { status: 'no_address' }); return 'skipped'; }
      const base = { addressId: address.id, projectId: address.projectId, target: address.target };
      if (!senderAllowed(address, full.from?.address ?? '')) {
        await this.repo.finishItem(companyId, itemId, { ...base, status: 'rejected_sender' });
        return 'skipped';
      }
      const body = plainBody(full);
      const reply = await this.findReplyTarget(companyId, address, itemId, full, m.threadId ?? null);
      if (reply) {
        await this.attachReply(companyId, client, address, itemId, full, body, reply);
      } else if (address.target === 'rfi') {
        await this.fileRfi(companyId, client, address, itemId, full, body);
      } else if (address.target === 'snag') {
        await this.fileSnag(companyId, client, address, itemId, full, body);
      } else {
        await this.fileDocuments(companyId, client, address, itemId, full, body);
      }
      return 'filed';
    } catch (e) {
      this.log.warn(`mail intake: message ${m.id} failed: ${e instanceof HttpRequestError ? `HTTP ${e.status}` : errorMessage(e)}`);
      await this.repo.finishItem(companyId, itemId, {
        status: 'failed', addressId: address?.id ?? null, projectId: address?.projectId ?? null, target: address?.target ?? null,
        errorCode: e instanceof HttpRequestError ? `http_${e.status}` : 'filing_failed',
      }).catch(() => undefined);
      return 'failed';
    }
  }

  /** A reply belongs to the item first filed from the same OpenInbox conversation, or to the RFI or snag its subject quotes. */
  private async findReplyTarget(companyId: string, address: MailIntakeAddress, itemId: string, m: OiMessage, threadId: number | null): Promise<ReplyTarget | null> {
    if (threadId) {
      const parent = await this.repo.findThreadParent(companyId, threadId, address.projectId, itemId);
      if (parent) return { parent, resourceType: parent.resourceType, resourceId: parent.resourceId, target: parent.target ?? address.target };
    }
    if (!isReplySubject(m.subject)) return null;
    const ref = referencedNumber(m.subject);
    if (ref?.kind === 'rfi') {
      const id = await this.repo.findRfiByNumber(companyId, address.projectId, ref.number);
      if (id) return { parent: null, resourceType: 'rfi', resourceId: id, target: 'rfi' };
    }
    if (ref?.kind === 'snag') {
      const id = await this.repo.findSnagByNumber(companyId, address.projectId, ref.number);
      if (id) return { parent: null, resourceType: 'snag_item', resourceId: id, target: 'snag' };
    }
    return null;
  }

  private fileRule(target: MailIntakeTarget, documentCategory: string | null): FileRule {
    if (target === 'document') {
      const cat = (documentCategory && isDocumentCategory(documentCategory) ? documentCategory : 'SITE_DRAWING') as DocumentCategory;
      return { allowedExtensions: allowedUploadExtensions(cat), maxBytes: Math.min(DOCUMENT_MAX_BYTES, OI_MAX_ATTACHMENT_BYTES), maxFiles: 20 };
    }
    return { allowedExtensions: ATTACHMENT_ALLOWED_EXTENSIONS, maxBytes: ATTACHMENT_MAX_SIZE, maxFiles: 10 };
  }

  /** Downloads the files a target accepts and stores them under the project's own key folder. */
  private async storeFiles(companyId: string, projectId: string, client: OpenInboxClient, m: OiMessage, target: MailIntakeTarget, documentCategory: string | null): Promise<MailIntakeFile[]> {
    const folder = target === 'rfi' ? 'rfi-attachments' : target === 'snag' ? 'snag-items' : 'documents';
    const out: MailIntakeFile[] = [];
    for (const d of decideFiles(m.attachments ?? [], target, this.fileRule(target, documentCategory))) {
      const meta = { name: d.name, size: d.attachment.size, contentType: d.attachment.contentType || 'application/octet-stream' };
      if (!d.ok) { if (d.reason !== 'inline') out.push({ ...meta, storageKey: null, skippedReason: d.reason }); continue; }
      try {
        const file = await client.getAttachment(d.attachment.id);
        const key = this.storage.generateKey(companyId, projectId, folder, d.name);
        await this.storage.upload(key, file.content, file.contentType || meta.contentType);
        out.push({ ...meta, size: file.content.length, storageKey: key, skippedReason: null });
      } catch (e) {
        this.log.warn(`mail intake: attachment ${d.attachment.id} not stored: ${e instanceof HttpRequestError ? `HTTP ${e.status}` : errorMessage(e)}`);
        out.push({ ...meta, storageKey: null, skippedReason: 'download_failed' });
      }
    }
    return out;
  }

  private emailLine(m: OiMessage): string {
    const who = m.from?.name ? `${m.from.name} <${m.from.address}>` : m.from?.address ?? 'unknown sender';
    const at = new Date(m.receivedAt || m.sentAt || Date.now()).toISOString().replace('T', ' ').slice(0, 16);
    return `Received by email from ${who} on ${at} UTC.`;
  }

  private async fileRfi(companyId: string, client: OpenInboxClient, a: MailIntakeAddress, itemId: string, m: OiMessage, body: string) {
    const subject = (cleanSubject(m.subject) || 'RFI received by email').padEnd(3, '.').slice(0, 500);
    const question = `${body || '(The email had no text.)'}\n\n${this.emailLine(m)}`;
    const discipline = (a.rfiDiscipline && RFI_DISCIPLINES.includes(a.rfiDiscipline as RfiDiscipline) ? a.rfiDiscipline : 'other') as RfiDiscipline;
    const rfi = await this.rfis.create(companyId, a.projectId, a.fileAsUserId, {
      subject, question, discipline, disciplineOther: discipline === 'other' ? 'Received by email' : undefined,
      origin: 'email', originReference: (m.messageId ?? `openinbox:${m.id}`).slice(0, 255),
    } as Parameters<RfisService['create']>[3]);
    const files = await this.storeFiles(companyId, a.projectId, client, m, 'rfi', null);
    for (const f of files) {
      if (!f.storageKey) continue;
      await this.rfiAttachments.addAttachment(companyId, a.projectId, rfi.id as string, a.fileAsUserId, { storageKey: f.storageKey, filename: f.name, sizeBytes: Math.max(1, f.size), kind: 'query' });
    }
    await this.repo.finishItem(companyId, itemId, { status: 'filed', addressId: a.id, projectId: a.projectId, target: 'rfi', resourceType: 'rfi', resourceId: rfi.id as string, files, bodyText: body.slice(0, 4000) });
    await this.alert(companyId, a, 'rfi', `New RFI by email: ${rfi.rfiNumber as string} ${subject}`, 'rfi', rfi.id as string, 'mail_intake_rfi');
  }

  private async fileSnag(companyId: string, client: OpenInboxClient, a: MailIntakeAddress, itemId: string, m: OiMessage, body: string) {
    const title = (cleanSubject(m.subject) || 'Snag received by email').slice(0, 255);
    const snag = await this.snags.create(companyId, a.projectId, a.fileAsUserId, { title, description: `${body}\n\n${this.emailLine(m)}`.trim() } as Parameters<SnaggingService['create']>[3]);
    const files = await this.storeFiles(companyId, a.projectId, client, m, 'snag', null);
    for (const f of files) {
      if (!f.storageKey) continue;
      await this.snags.addAttachment(companyId, a.projectId, snag.id as string, a.fileAsUserId, { storageKey: f.storageKey, filename: f.name, sizeBytes: Math.max(1, f.size), comment: 'Photo received by email' } as Parameters<SnaggingService['addAttachment']>[4]);
    }
    await this.repo.finishItem(companyId, itemId, { status: 'filed', addressId: a.id, projectId: a.projectId, target: 'snag', resourceType: 'snag_item', resourceId: snag.id as string, files, bodyText: body.slice(0, 4000) });
    await this.alert(companyId, a, 'sor', `New snag by email: ${snag.snagNumber as string} ${title}`, 'snag_item', snag.id as string, 'mail_intake_snag');
  }

  /**
   * Documents are not registered automatically: a drawing's identity (number, revision, contractor) decides whether
   * it becomes a new drawing, a new revision or a conflict, and the Documents Hub's rule is that a person confirms it.
   * The files wait in the Pending Engineering Review queue with the sender and date kept, and the reviewer registers
   * each one from there.
   */
  private async fileDocuments(companyId: string, client: OpenInboxClient, a: MailIntakeAddress, itemId: string, m: OiMessage, body: string) {
    const files = await this.storeFiles(companyId, a.projectId, client, m, 'document', a.documentCategory);
    await this.repo.finishItem(companyId, itemId, { status: 'pending_review', addressId: a.id, projectId: a.projectId, target: 'document', files, bodyText: body.slice(0, 4000) });
    const n = files.filter((f) => f.storageKey).length;
    await this.alert(companyId, a, 'submittal', `${n} document${n === 1 ? '' : 's'} by email from ${m.from?.address ?? 'unknown sender'}: pending engineering review`, 'mail_intake_item', itemId, 'mail_intake_document');
  }

  private async attachReply(companyId: string, client: OpenInboxClient, a: MailIntakeAddress, itemId: string, m: OiMessage, body: string, r: ReplyTarget) {
    const text = `${body || '(The email had no text.)'}\n\n${this.emailLine(m)}`;
    const base = { addressId: a.id, projectId: a.projectId, target: r.target, parentItemId: r.parent?.id ?? null, bodyText: body.slice(0, 4000) };
    if (r.resourceType === 'rfi' && r.resourceId) {
      const comment = await this.rfiComments.addComment(companyId, a.projectId, r.resourceId, a.fileAsUserId, { body: text });
      const files = await this.storeFiles(companyId, a.projectId, client, m, 'rfi', null);
      for (const f of files) {
        if (!f.storageKey) continue;
        await this.rfiAttachments.addAttachment(companyId, a.projectId, r.resourceId, a.fileAsUserId, { storageKey: f.storageKey, filename: f.name, sizeBytes: Math.max(1, f.size), kind: 'comment', commentId: comment.id as string });
      }
      await this.repo.finishItem(companyId, itemId, { ...base, status: 'reply_attached', resourceType: 'rfi', resourceId: r.resourceId, files });
      return;
    }
    if (r.resourceType === 'snag_item' && r.resourceId) {
      await this.snags.addActivity(companyId, a.projectId, r.resourceId, a.fileAsUserId, { activityType: 'comment', content: text });
      const files = await this.storeFiles(companyId, a.projectId, client, m, 'snag', null);
      for (const f of files) {
        if (!f.storageKey) continue;
        await this.snags.addAttachment(companyId, a.projectId, r.resourceId, a.fileAsUserId, { storageKey: f.storageKey, filename: f.name, sizeBytes: Math.max(1, f.size), comment: 'Received by email' } as Parameters<SnaggingService['addAttachment']>[4]);
      }
      await this.repo.finishItem(companyId, itemId, { ...base, status: 'reply_attached', resourceType: 'snag_item', resourceId: r.resourceId, files });
      return;
    }
    // A reply on an emailed submission (consultant comments): kept with that submission's review history.
    const files = await this.storeFiles(companyId, a.projectId, client, m, 'document', a.documentCategory);
    await this.repo.finishItem(companyId, itemId, { ...base, status: 'reply_attached', resourceType: r.parent?.resourceType ?? 'mail_intake_item', resourceId: r.parent?.resourceId ?? r.parent?.id ?? null, files });
    await this.alert(companyId, a, 'submittal', `Reply by email on "${cleanSubject(r.parent?.subject ?? m.subject)}" from ${m.from?.address ?? 'unknown sender'}`, 'mail_intake_item', r.parent?.id ?? itemId, 'mail_intake_reply');
  }

  /** Alerts the address's role on the project (or, with no role or nobody in it, the person it is filed as). */
  private async alert(companyId: string, a: MailIntakeAddress, category: NotificationCategory, title: string, resourceType: string, resourceId: string, type: string) {
    try {
      const users = a.alertRole ? await this.repo.usersWithRole(companyId, a.projectId, a.alertRole) : [];
      const recipients = users.length ? users : [a.fileAsUserId];
      for (const userId of recipients) {
        await this.notifications.create(companyId, { userId, type, title: title.slice(0, 250), resourceType, resourceId, projectId: a.projectId, category, priority: 'normal', actionRequired: true });
      }
    } catch (e) {
      this.log.warn(`mail intake: alert failed: ${errorMessage(e)}`);
    }
  }

  // ── Documents review queue ───────────────────────────────────────────────────────────────────

  /** File-name suggestions for the register form of a pending document. */
  suggestions(item: MailIntakeItem) {
    return item.files.map((f) => (f.storageKey && !f.drawingId && !f.dismissed ? suggestDrawingFields(f.name, item.subject) : null));
  }

  async registerFile(companyId: string, userId: string, itemId: string, index: number, input: RegisterFileInput) {
    const item = await this.repo.getItem(companyId, itemId);
    if (!item || item.target !== 'document' || !item.projectId) throw new NotFoundException('Item not found.');
    const address = item.addressId ? await this.repo.getAddress(companyId, item.addressId) : null;
    const file = item.files[index];
    if (!file || !file.storageKey) throw new BadRequestException('That file was not stored.');
    if (file.drawingId) throw new BadRequestException('That file is already registered.');
    const drawing = await this.drawings.registerDrawing(companyId, item.projectId, userId, {
      drawingNumber: input.drawingNumber.trim(), drawingTitle: input.drawingTitle.trim(), revisionNumber: input.revisionNumber.trim(),
      workflowStatus: 'UNDER_REVIEW', issueDate: new Date(item.receivedAt).toISOString(), storageKey: file.storageKey,
      documentCategory: (address?.documentCategory ?? 'SITE_DRAWING') as DocumentCategory,
      contractorId: input.contractorId, submissionType: input.submissionType, discipline: input.discipline,
    } as Parameters<SiteDrawingsService['registerDrawing']>[3]);
    const files = item.files.map((f, i) => (i === index ? { ...f, drawingId: drawing.id as string } : f));
    await this.repo.updateItemFiles(companyId, itemId, files, this.queueStatus(files));
    return { drawingId: drawing.id as string };
  }

  async dismissFile(companyId: string, itemId: string, index: number) {
    const item = await this.repo.getItem(companyId, itemId);
    if (!item || item.target !== 'document') throw new NotFoundException('Item not found.');
    if (!item.files[index]) throw new BadRequestException('Unknown file.');
    const files = item.files.map((f, i) => (i === index ? { ...f, dismissed: true } : f));
    await this.repo.updateItemFiles(companyId, itemId, files, this.queueStatus(files));
    return { dismissed: true };
  }

  /** The item leaves the review queue once every stored file is registered or dismissed. */
  private queueStatus(files: MailIntakeFile[]): MailIntakeItem['status'] {
    return files.every((f) => !f.storageKey || f.drawingId || f.dismissed) ? 'registered' : 'pending_review';
  }
}

export interface SyncResult { checked: number; filed: number; skipped: number; failed: number }

interface ReplyTarget { parent: MailIntakeItem | null; resourceType: string | null; resourceId: string | null; target: MailIntakeTarget }
