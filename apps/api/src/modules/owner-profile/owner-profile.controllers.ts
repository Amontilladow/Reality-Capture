import {
  Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Ip, Logger, NotFoundException, Param, ParseEnumPipe, Post, Put, Redirect,
  Res, ServiceUnavailableException, StreamableFile, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { ok } from '../../common/http/ok-response';
import { OwnerProfileService, type OwnerProfileFileKind } from './owner-profile.service';
import { ConfirmOwnerProfileImageDto, ConfirmOwnerProfileUploadDto, OwnerMessageDto, OwnerProfileUploadUrlDto, SaveOwnerProfileDto } from './owner-profile.dto';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../email/email.service';
import { escapeHtml, MIN_FILL_MS } from '../contact/contact.controller';

// Strips CR/LF so a submitted value can never add a mail header via the subject.
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');

enum FileKind { photo = 'photo', cv = 'cv' }

// The Platform Owner's profile editor (Future updates > About the Developer). Everyone else gets a 404, so the area
// is not revealed. Every write lands in owner_profile_audit and, through AuditInterceptor, in audit_log.
@ApiTags('platform-owner-profile')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
@Controller('platform/owner-profile')
export class OwnerProfileAdminController {
  constructor(private readonly svc: OwnerProfileService) {}

  @Get()
  @ApiOperation({ summary: 'The owner profile draft, its publish state and the verified owner identity' })
  async get(@CurrentUser() u: AuthenticatedUser) { return ok(await this.svc.get(u)); }

  @Put()
  @ApiOperation({ summary: 'Save the owner profile draft (not public until published)' })
  async save(@CurrentUser() u: AuthenticatedUser, @Body() dto: SaveOwnerProfileDto, @Ip() ip: string) {
    return ok(await this.svc.saveDraft(u, dto.content, ip));
  }

  @Get('preview')
  @ApiOperation({ summary: 'The public page as it would look from the current draft (owner only)' })
  async preview() { return ok(await this.svc.preview()); }

  @Post('upload-url') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Get an upload link for the profile photo, the CV PDF or a site picture' })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: OwnerProfileUploadUrlDto) {
    return ok(await this.svc.uploadUrl(u, dto.kind));
  }

  @Post('files')
  @ApiOperation({ summary: 'Confirm an uploaded photo or CV (its type and size are checked on the stored bytes)' })
  async confirm(@CurrentUser() u: AuthenticatedUser, @Body() dto: ConfirmOwnerProfileUploadDto, @Ip() ip: string) {
    return ok(await this.svc.confirmUpload(u, dto.kind, dto.storageKey, ip));
  }

  @Get('files/:kind/url')
  @ApiOperation({ summary: 'Short-lived link to the draft photo or CV (owner only)' })
  async fileUrl(@Param('kind', new ParseEnumPipe(FileKind)) kind: OwnerProfileFileKind) {
    return ok({ url: await this.svc.draftFileUrl(kind) });
  }

  @Delete('files/:kind') @HttpCode(200)
  @ApiOperation({ summary: 'Remove the draft photo or CV' })
  async removeFile(@CurrentUser() u: AuthenticatedUser, @Param('kind', new ParseEnumPipe(FileKind)) kind: OwnerProfileFileKind, @Ip() ip: string) {
    return ok(await this.svc.removeFile(u, kind, ip));
  }

  @Post('images')
  @ApiOperation({ summary: 'Confirm an uploaded site picture (project image or second portrait); returns its id for the draft' })
  async confirmImage(@CurrentUser() u: AuthenticatedUser, @Body() dto: ConfirmOwnerProfileImageDto, @Ip() ip: string) {
    return ok(await this.svc.confirmImage(u, dto.storageKey, ip));
  }

  @Get('images/urls')
  @ApiOperation({ summary: 'Short-lived links to the site pictures the draft refers to (owner only)' })
  async imageUrls() { return ok(await this.svc.draftImageUrls()); }

  @Delete('images/:id') @HttpCode(200)
  @ApiOperation({ summary: 'Delete a site picture the public page does not show' })
  async removeImage(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Ip() ip: string) {
    return ok(await this.svc.removeImage(u, id, ip));
  }

  @Post('publish') @HttpCode(200)
  @ApiOperation({ summary: 'Publish the draft: copies it into the snapshot the public page shows' })
  async publish(@CurrentUser() u: AuthenticatedUser, @Ip() ip: string) { return ok(await this.svc.publish(u, ip)); }

  @Post('unpublish') @HttpCode(200)
  @ApiOperation({ summary: 'Take the public page down' })
  async unpublish(@CurrentUser() u: AuthenticatedUser, @Ip() ip: string) { return ok(await this.svc.unpublish(u, ip)); }

  @Get('audit')
  @ApiOperation({ summary: 'The last 100 owner actions on the profile' })
  async audit() { return ok(await this.svc.auditTrail()); }
}

// The public "About the Developer" data. No sign-in. Answers 404 unless the server switch OWNER_PROFILE_PUBLIC is
// true AND the owner has published; returns only the published snapshot, through a fixed whitelist.
@ApiTags('public-owner-profile')
@Controller('public/owner-profile')
export class PublicOwnerProfileController {
  private readonly logger = new Logger(PublicOwnerProfileController.name);

  constructor(
    private readonly svc: OwnerProfileService,
    private readonly email?: EmailService,
    private readonly config?: ConfigService,
  ) {}

  // The Contact page form on moe.m4os.com (owner's ask, 30 Dec 2026). Nothing is stored: the message is emailed to
  // the inboxes in OWNER_CONTACT_TO, with Reply-To set to the visitor, so answering is a normal reply. Those addresses
  // stay on the server and are never returned to the page. Same spam controls as the M4OS contact form: a hidden trap
  // field, a minimum fill time and a tight per-IP limit; a bot gets the same 204 as a person. It works only while the
  // profile is published, so a switched-off site takes no mail.
  @Public()
  @Post('message')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 3, ttl: 600_000 } })
  @ApiOperation({ summary: 'Send a message to the site owner from the personal site Contact page' })
  async message(@Body() dto: OwnerMessageDto): Promise<void> {
    await this.svc.publicProfile(); // 404 while nothing is published
    if (dto.website || dto.elapsedMs < MIN_FILL_MS) {
      this.logger.warn(JSON.stringify({ type: 'owner_message_dropped', reason: dto.website ? 'trap' : 'too_fast' }));
      return;
    }
    const to = (this.config?.get<string>('email.ownerContactTo') ?? '').split(',').map((a) => a.trim()).filter(Boolean);
    const unavailable = 'Your message could not be sent right now. Please try again later, or message me on LinkedIn.';
    if (!this.email || to.length === 0) throw new ServiceUnavailableException(unavailable);
    const rows: [string, string][] = [['Name', dto.name], ['Email', dto.email], ['Company', dto.company ?? '']];
    const shown = rows.filter(([, v]) => v);
    const subject = oneLine(`Personal site message from ${dto.name}${dto.company ? ` (${dto.company})` : ''}`).slice(0, 200);
    const text = `${shown.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nMessage:\n${dto.message}\n\nSent from the Contact page on moe.m4os.com. Reply to this email to answer.\n`;
    const html = `
      <table cellpadding="4">${shown.map(([k, v]) => `<tr><td><b>${k}</b></td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
      <p><b>Message</b></p><p style="white-space:pre-wrap">${escapeHtml(dto.message)}</p>
      <p style="color:#666">Sent from the Contact page on moe.m4os.com. Reply to this email to answer.</p>`;
    try {
      await this.email.send(to.join(', '), subject, text, html, dto.email);
    } catch (err) {
      this.logger.error(`Owner message email failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException(unavailable);
    }
  }

  @Public()
  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'The published About the Developer profile' })
  async get() { return ok(await this.svc.publicProfile()); }

  // A site picture the published page shows (an authorised project's image or the second portrait). The bytes come
  // from the API with a long cache: an image id names one upload and never changes, so a returning visitor's browser
  // reuses it instead of downloading it again through a new short-lived link every visit.
  @Public()
  @Get('image/:id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Open a published site picture' })
  async image(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const { body, contentType } = await this.svc.publicImageBytes(id);
    res.set({ 'Content-Type': contentType, 'Content-Length': String(body.length) });
    return new StreamableFile(body);
  }

  // The published photo: bytes with a one-hour cache (the address stays the same when the owner replaces it).
  // Helmet's default Cross-Origin-Resource-Policy (same-origin) would stop moe.m4os.com from showing it.
  @Public()
  @Get('photo')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Open the published photo' })
  async photo(@Res({ passthrough: true }) res: Response) {
    const { body, contentType } = await this.svc.publicPhotoBytes();
    res.set({ 'Content-Type': contentType, 'Content-Length': String(body.length) });
    return new StreamableFile(body);
  }

  // The published CV: a 302 to a short-lived signed link, so the storage bucket itself stays private.
  @Public()
  @Get(':kind')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Redirect()
  @ApiOperation({ summary: 'Download the published CV (cv)' })
  async file(@Param('kind') kind: string) {
    if (kind !== 'cv') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return { url: await this.svc.publicFileUrl(kind), statusCode: 302 };
  }
}
