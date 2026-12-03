import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { VaultService } from './vault.service';
import { VaultCreateFolderDto, VaultRegisterFileDto, VaultUpdateFileDto, VaultUpdateFolderDto, VaultUploadUrlDto } from './dto/vault.dto';

// Every route in this controller is Platform Owner only. Anyone else receives 404, exactly as for a route that
// does not exist. The check is server-side (PlatformOwnerGuard re-verifies against the database); hiding the
// navigation entry in the web app is only a convenience.
@ApiTags('private-vault')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
@Controller('vault')
export class VaultController {
  constructor(private readonly svc: VaultService) {}

  @Get('usage') async usage() { return { data: await this.svc.usage(), error: null }; }
  @Get('browse') async browse(@Query('folderId') folderId?: string) {
    // Validated by hand: this Nest version's ParseUUIDPipe rejects an omitted optional value.
    if (folderId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(folderId)) throw new BadRequestException('folderId must be a UUID.');
    return { data: await this.svc.browse(folderId ?? null), error: null };
  }
  @Get('audit') async audit() { return { data: await this.svc.auditTrail(), error: null }; }

  @Get('folders') async folders() { return { data: await this.svc.listFolders(), error: null }; }
  @Post('folders') async createFolder(@CurrentUser() u: AuthenticatedUser, @Body() dto: VaultCreateFolderDto, @Ip() ip: string) { return { data: await this.svc.createFolder(u, dto, ip), error: null }; }
  @Patch('folders/:id') async updateFolder(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VaultUpdateFolderDto, @Ip() ip: string) { return { data: await this.svc.updateFolder(u, id, dto, ip), error: null }; }
  @Delete('folders/:id') @HttpCode(200) async deleteFolder(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) { return { data: await this.svc.deleteFolder(u, id, ip), error: null }; }

  @Post('upload-url') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: VaultUploadUrlDto) { return { data: await this.svc.getUploadUrl(u, dto), error: null }; }
  @Post('files') async register(@CurrentUser() u: AuthenticatedUser, @Body() dto: VaultRegisterFileDto, @Ip() ip: string) { return { data: await this.svc.registerFile(u, dto, ip), error: null }; }
  @Patch('files/:id') async updateFile(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VaultUpdateFileDto, @Ip() ip: string) { return { data: await this.svc.updateFile(u, id, dto, ip), error: null }; }
  @Get('files/:id/download-url') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async download(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) { return { data: await this.svc.downloadUrl(u, id, ip), error: null }; }
  @Delete('files/:id') @HttpCode(200) async deleteFile(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) { return { data: await this.svc.deleteFile(u, id, ip), error: null }; }
}
