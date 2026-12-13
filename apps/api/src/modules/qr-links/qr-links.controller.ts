import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsUUID } from 'class-validator';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { QrLinksService, type QrLinkFile } from './qr-links.service';
import { CreateQrLinkDto, QR_ENTITY_TYPES, type QrEntityType } from './dto/qr-links.dto';

class ListQrLinksQuery {
  @IsIn(QR_ENTITY_TYPES as unknown as string[]) entityType!: QrEntityType;
  @IsUUID() entityId!: string;
}

// A signed-in browser fetches the file with a script (it needs the sign-in header), and a script cannot follow
// a redirect to the storage host, so for those callers a library document answers with its signed address as JSON.
function send(file: QrLinkFile, res: Response, inline: boolean, redirectAsJson = false): StreamableFile | { data: { url: string; fileName: string }; error: null } | void {
  if (file.kind === 'redirect') {
    if (redirectAsJson) return { data: { url: file.url as string, fileName: file.fileName }, error: null };
    res.redirect(302, file.url as string);
    return;
  }
  const safe = file.fileName.replace(/[^\w. -]/g, '_');
  res.set({
    'Content-Type': file.contentType ?? 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safe}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return new StreamableFile(file.bytes as Buffer);
}

// ── Signed-in side: create, list, revoke, and open a link as an M4OS user ────
@ApiTags('qr-links')
@ApiBearerAuth()
@Controller('qr-links')
export class QrLinksController {
  constructor(private readonly svc: QrLinksService) {}

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a share link (and QR code) for a drawing or library document' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateQrLinkDto) {
    return { data: await this.svc.create(u, dto), error: null };
  }

  @Get()
  @ApiOperation({ summary: 'List the share links of one drawing or document' })
  async list(@CurrentUser() u: AuthenticatedUser, @Query() q: ListQrLinksQuery) {
    return { data: await this.svc.list(u, q.entityType, q.entityId), error: null };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Turn a share link off immediately' })
  async revoke(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.revoke(u, id), error: null };
  }

  @Get('open/:token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'What a link points to, for a signed-in user of the same company' })
  async open(@CurrentUser() u: AuthenticatedUser, @Param('token') token: string) {
    return { data: await this.svc.open(token, u), error: null };
  }

  @Get('open/:token/file')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'The file behind a link (drawings carry the current status stamp)' })
  async file(@CurrentUser() u: AuthenticatedUser, @Param('token') token: string, @Query('inline') inline: string | undefined, @Res({ passthrough: true }) res: Response) {
    return send(await this.svc.file(token, u), res, inline === '1', true);
  }
}

// ── Anonymous side: only links created as "anyone with the link" answer here ─
@ApiTags('qr-links')
@Controller('public/qr')
export class QrLinksPublicController {
  constructor(private readonly svc: QrLinksService) {}

  @Public()
  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'What a public link points to; a members-only link only answers that it needs a sign-in' })
  async open(@Param('token') token: string) {
    return { data: await this.svc.open(token, null), error: null };
  }

  @Public()
  @Get(':token/file')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'The file behind a public link (drawings carry the current status stamp)' })
  async file(@Param('token') token: string, @Query('inline') inline: string | undefined, @Res({ passthrough: true }) res: Response) {
    return send(await this.svc.file(token, null), res, inline === '1');
  }
}
