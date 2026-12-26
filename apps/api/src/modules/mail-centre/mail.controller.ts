import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpStatus, NotFoundException, Param, Patch, Post,
  Query, Redirect, Res, UploadedFiles, UseGuards, UseInterceptors, CanActivate, Injectable, Logger,
} from '@nestjs/common';
import { errorMessage } from '../../common/exceptions/error-message';
import { ConfigService } from '@nestjs/config';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { MailAccountsService } from './mail-accounts.service';
import { MailMicrosoftClient } from './mail-microsoft.client';
import { MailService } from './mail.service';
import { signMailState, verifyMailState } from './mail-oauth-state.util';
import { ImapMailProvider } from './providers/imap-mail.provider';
import { AddImapAccountDto, AddOpenInboxAccountDto, ComposeDto, ListMessagesQueryDto, UpdateMessageDto } from './dto/mail.dto';
import { OpenInboxClient, normaliseOpenInboxBaseUrl } from '../mail-intake/openinbox/openinbox.client';
import { SsrfBlockedError } from '../../common/net/ssrf-guard';
import { HttpRequestError } from '../../common/http/request-json';
import type { ComposeInput } from './mail.types';
import { ok } from '../../common/http/ok-response';

/** Every /mail route is 404 until MAIL_CENTRE_ENABLED=true. */
@Injectable()
export class MailEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  canActivate(): boolean {
    if (!this.config.get<boolean>('mail.enabled')) throw new NotFoundException();
    return true;
  }
}

interface UploadedAttachment { originalname: string; mimetype: string; buffer: Buffer; size: number }
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;

// Ownership model: the caller's company and user id come ONLY from the verified
// JWT. No route takes a user id, and no route lets an administrator read
// another person's mailbox: there is deliberately no role check that widens access.
@ApiTags('mail')
@ApiBearerAuth()
@UseGuards(MailEnabledGuard)
@Controller('mail')
export class MailController {
  private readonly logger = new Logger(MailController.name);
  constructor(
    private readonly accounts: MailAccountsService,
    private readonly mail: MailService,
    private readonly ms: MailMicrosoftClient,
    private readonly config: ConfigService,
  ) {}

  // Mail accounts belong to one user: every route acts for the caller only.
  private owner(user: AuthenticatedUser) {
    if (user.pendingApproval) throw new ForbiddenException('Your account is awaiting approval.');
    return { companyId: user.companyId, userId: user.id };
  }

  // Cheap probe for the web app's navigation: 404 (from MailEnabledGuard) while the feature flag is off.
  @Get('status')
  status() {
    // openInbox: whether the OpenInbox account type is offered (OPENINBOX_ENABLED, off by default).
    return ok({ enabled: true, openInbox: this.config.get<boolean>('openinbox.enabled') === true });
  }

  @Get('accounts')
  async list(@CurrentUser() user: AuthenticatedUser) {
    const { companyId, userId } = this.owner(user);
    return ok(await this.accounts.listForUser(companyId, userId));
  }

  @Get('microsoft/authorize-url')
  authorizeUrl(@CurrentUser() user: AuthenticatedUser) {
    const { companyId, userId } = this.owner(user);
    const state = signMailState(this.config.get<string>('jwt.accessSecret')!, companyId, userId);
    return ok({ url: this.ms.buildAuthorizeUrl(state) });
  }

  // Microsoft redirects the browser here; the signed state is the authorization.
  @Public()
  @Get('microsoft/callback')
  @Redirect()
  async callback(@Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    const front = this.config.get<string>('app.frontendUrl');
    const redirectTo = (outcome: string) => ({ url: `${front}/mail?microsoft=${outcome}`, statusCode: HttpStatus.FOUND });
    if (error || !code || !state) return redirectTo(error === 'access_denied' ? 'declined' : 'failed');
    try {
      const { companyId, userId } = verifyMailState(this.config.get<string>('jwt.accessSecret')!, state);
      const tokens = await this.ms.exchangeCode(code);
      await this.accounts.create(companyId, userId, {
        provider: 'microsoft', email: tokens.email!, secret: tokens.accessToken, refreshToken: tokens.refreshToken, tokenExpiresAt: tokens.expiresAt, scopes: tokens.scopes,
      });
      return redirectTo('connected');
    } catch (e) {
      // The user only sees 'failed'; keep the real cause for support.
      this.logger.warn(`Microsoft mail account sign-in callback failed: ${errorMessage(e)}`);
      return redirectTo('failed');
    }
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('accounts/imap')
  async addImap(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddImapAccountDto) {
    const { companyId, userId } = this.owner(user);
    const cfg = { imapHost: dto.imapHost.trim().toLowerCase(), imapPort: dto.imapPort, smtpHost: dto.smtpHost.trim().toLowerCase(), smtpPort: dto.smtpPort, username: (dto.username ?? dto.email).trim() };
    // Google shows app passwords in four groups separated by spaces; the real password has none.
    const password = cfg.imapHost.endsWith('gmail.com') ? dto.password.replace(/\s+/g, '') : dto.password;
    const provider = new ImapMailProvider(cfg, dto.email, password);
    try {
      await provider.verify();
    } catch (e) {
      throw this.signInError('IMAP', e);
    }
    try {
      await provider.verifySmtp();
    } catch (e) {
      throw this.signInError('SMTP', e);
    }
    const id = await this.accounts.create(companyId, userId, { provider: 'imap', email: dto.email, label: dto.label ?? null, config: cfg, secret: password });
    return ok({ id });
  }

  // OpenInbox (self-hosted mail): the instance address and an Inbox API key with read (and send, to reply).
  // 404 while OPENINBOX_ENABLED is off. The key is checked against the instance before it is stored encrypted.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('accounts/openinbox')
  async addOpenInbox(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddOpenInboxAccountDto) {
    const { companyId, userId } = this.owner(user);
    if (!this.config.get<boolean>('openinbox.enabled')) throw new NotFoundException();
    let baseUrl: string;
    try { baseUrl = normaliseOpenInboxBaseUrl(dto.baseUrl); } catch (e) {
      throw new BadRequestException(e instanceof SsrfBlockedError ? e.message : 'The OpenInbox address is not valid.');
    }
    const client = new OpenInboxClient(baseUrl, dto.apiKey.trim());
    let email: string;
    try {
      const me = await client.me();
      if (!me.key?.scopes?.includes('read')) throw new BadRequestException('This API key needs the read permission.');
      const boxes = await client.mailboxes();
      email = (dto.email?.trim() || me.user?.email || boxes[0]?.address || '').toLowerCase();
      if (!email) throw new BadRequestException('This API key has no mailbox.');
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      const status = e instanceof HttpRequestError ? e.status : undefined;
      this.logger.warn(`OpenInbox account check failed: ${status ? `HTTP ${status}` : (e as { code?: string }).code ?? (e as Error).name}`);
      if (status === 401) throw new BadRequestException('OpenInbox did not accept this API key.');
      if (e instanceof SsrfBlockedError) throw new BadRequestException(`The OpenInbox address is not allowed: ${e.message}.`);
      throw new BadRequestException('Could not reach OpenInbox at that address.');
    }
    const id = await this.accounts.create(companyId, userId, { provider: 'openinbox', email, label: dto.label ?? null, config: { baseUrl }, secret: dto.apiKey.trim() });
    return ok({ id });
  }

  /** Maps a connection failure to a safe, specific message. Logs only the error code, never a secret. */
  private signInError(stage: 'IMAP' | 'SMTP', e: unknown): BadRequestException {
    if (e instanceof BadRequestException) return e;
    const x = e as { code?: string; authenticationFailed?: boolean; responseText?: string; responseStatus?: string; message?: string };
    const code = x.code ?? x.responseStatus ?? 'unknown';
    this.logger.warn(`Mail account sign-in failed at ${stage}: ${code}${x.authenticationFailed ? ' (authentication)' : ''}`);
    const auth = x.authenticationFailed === true || code === 'EAUTH' || /AUTHENTICATIONFAILED|Invalid credentials|Username and Password not accepted/i.test(`${x.responseText ?? ''} ${x.message ?? ''}`);
    if (auth) return new BadRequestException(`The ${stage} server rejected the sign-in. Check the email address and use an app password (not your normal password).`);
    if (/CERT|SELF_SIGNED|ALTNAME/i.test(code)) return new BadRequestException(`The ${stage} server's security certificate could not be verified.`);
    if (['ECONNREFUSED', 'ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'ENOTFOUND', 'EDNS', 'ECONNRESET'].includes(code)) return new BadRequestException(`Could not reach the ${stage} server (${code}). Check the server name and port.`);
    return new BadRequestException(`Could not sign in at the ${stage} step (${code}). Check the server names, port and password.`);
  }

  @Delete('accounts/:accountId')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string) {
    const { companyId, userId } = this.owner(user);
    if (!(await this.accounts.remove(companyId, userId, accountId))) throw new NotFoundException('Mail account not found.');
    return ok({ disconnected: true });
  }

  @Get('accounts/:accountId/folders')
  async folders(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string) {
    const { companyId, userId } = this.owner(user);
    return ok(await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.listFolders()));
  }

  @Get('accounts/:accountId/messages')
  async messages(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Query() q: ListMessagesQueryDto) {
    const { companyId, userId } = this.owner(user);
    const page = await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.listMessages({
      folderId: q.folderId, search: q.search, unreadOnly: q.unread, starredOnly: q.starred, cursor: q.cursor, limit: q.limit ?? 25,
    }));
    return { data: page.messages, meta: { nextCursor: page.nextCursor }, error: null };
  }

  @Get('accounts/:accountId/messages/:messageId')
  async message(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Param('messageId') messageId: string) {
    const { companyId, userId } = this.owner(user);
    return ok(await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.getMessage(messageId)));
  }

  @Get('accounts/:accountId/messages/:messageId/attachments/:attachmentId')
  async attachment(
    @CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Param('messageId') messageId: string,
    @Param('attachmentId') attachmentId: string, @Res() res: Response,
  ) {
    const { companyId, userId } = this.owner(user);
    const attachment = await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.getAttachment(messageId, attachmentId));
    res.set({
      'Content-Type': attachment.contentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name).replace(/['()]/g, escape)}`,
      'Content-Length': String(attachment.content.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'private, no-store',
    });
    res.send(attachment.content);
  }

  @Patch('accounts/:accountId/messages/:messageId')
  async update(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Param('messageId') messageId: string, @Body() dto: UpdateMessageDto) {
    const { companyId, userId } = this.owner(user);
    await this.mail.withAccount(companyId, userId, accountId, async (provider) => {
      if (dto.isRead !== undefined) await provider.setRead(messageId, dto.isRead);
      if (dto.isStarred !== undefined) await provider.setStarred(messageId, dto.isStarred);
    });
    return ok({ updated: true });
  }

  @Post('accounts/:accountId/messages/:messageId/archive')
  async archive(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Param('messageId') messageId: string) {
    const { companyId, userId } = this.owner(user);
    await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.archive(messageId));
    return ok({ archived: true });
  }

  @Delete('accounts/:accountId/messages/:messageId')
  async trash(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Param('messageId') messageId: string) {
    const { companyId, userId } = this.owner(user);
    await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.trash(messageId));
    return ok({ trashed: true });
  }

  // Multipart: `payload` (JSON string, see ComposeDto) plus up to 10 `attachments` files.
  private async parseCompose(payload: string | undefined, files: UploadedAttachment[] = []): Promise<ComposeInput> {
    let raw: unknown;
    try { raw = JSON.parse(payload ?? ''); } catch { throw new BadRequestException('Invalid message payload.'); }
    const dto = plainToInstance(ComposeDto, raw);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: false });
    if (errors.length) throw new BadRequestException('Invalid message: check recipients and subject.');
    if (!dto.to?.length && !dto.cc?.length && !dto.bcc?.length) throw new BadRequestException('Add at least one recipient.');
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) throw new BadRequestException('Attachments are larger than 20 MB in total.');
    return {
      to: dto.to ?? [], cc: dto.cc ?? [], bcc: dto.bcc ?? [], subject: dto.subject, bodyText: dto.bodyText, bodyHtml: dto.bodyHtml,
      inReplyTo: dto.inReplyTo,
      attachments: files.map((f) => ({ filename: f.originalname.replace(/[\r\n"]/g, '_').slice(0, 200), contentType: f.mimetype, content: f.buffer })),
    };
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('accounts/:accountId/send')
  @UseInterceptors(FilesInterceptor('attachments', 10, { limits: { fileSize: MAX_FILE, files: 10 } }))
  async send(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Body('payload') payload: string, @UploadedFiles() files: UploadedAttachment[]) {
    const { companyId, userId } = this.owner(user);
    const input = await this.parseCompose(payload, files);
    await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.send(input));
    return ok({ sent: true });
  }

  @Post('accounts/:accountId/drafts')
  @UseInterceptors(FilesInterceptor('attachments', 10, { limits: { fileSize: MAX_FILE, files: 10 } }))
  async draft(@CurrentUser() user: AuthenticatedUser, @Param('accountId') accountId: string, @Body('payload') payload: string, @UploadedFiles() files: UploadedAttachment[]) {
    const { companyId, userId } = this.owner(user);
    const input = await this.parseCompose(payload, files);
    return ok(await this.mail.withAccount(companyId, userId, accountId, (provider) => provider.saveDraft(input)));
  }
}
