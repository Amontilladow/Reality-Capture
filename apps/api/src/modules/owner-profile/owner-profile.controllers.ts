import {
  Body, Controller, Delete, Get, Header, HttpCode, Ip, NotFoundException, Param, ParseEnumPipe, Post, Put, Redirect, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { ok } from '../../common/http/ok-response';
import { OwnerProfileService, type OwnerProfileFileKind } from './owner-profile.service';
import { ConfirmOwnerProfileImageDto, ConfirmOwnerProfileUploadDto, OwnerProfileUploadUrlDto, SaveOwnerProfileDto } from './owner-profile.dto';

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
  constructor(private readonly svc: OwnerProfileService) {}

  @Public()
  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'The published About the Developer profile' })
  async get() { return ok(await this.svc.publicProfile()); }

  // A site picture the published page shows (an authorised project's image or the second portrait).
  @Public()
  @Get('image/:id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Redirect()
  @ApiOperation({ summary: 'Open a published site picture' })
  async image(@Param('id') id: string) {
    return { url: await this.svc.publicImageUrl(id), statusCode: 302 };
  }

  // A 302 to a short-lived signed link, so the storage bucket itself stays private.
  // Helmet's default Cross-Origin-Resource-Policy (same-origin) would stop moe.m4os.com from showing the photo,
  // because browsers check that header on the redirect too; these two published files are meant for any site.
  @Public()
  @Get(':kind')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Redirect()
  @ApiOperation({ summary: 'Download the published CV (cv) or open the published photo (photo)' })
  async file(@Param('kind') kind: string) {
    if (kind !== 'cv' && kind !== 'photo') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return { url: await this.svc.publicFileUrl(kind), statusCode: 302 };
  }
}
