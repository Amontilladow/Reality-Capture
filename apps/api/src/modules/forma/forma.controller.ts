import { BadRequestException, Body, Controller, Get, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { fileExtensionOf, type AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { FormaFileDto, FormaUploadUrlDto } from './dto/forma-file.dto';
import { ok } from '../../common/http/ok-response';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { FormaService } from './forma.service';

// Supporting documents for a design (supplier data, certificates, wind data), kept under the company's own prefix.
const FILE_TYPES = ['pdf', 'jpg', 'jpeg', 'png', 'xlsx', 'docx'];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
const SLOT = 'forma';

// The platform owner's alone while FORMA is being tested (owner, 1 Jan 2027); hidden (404) from everyone else.
@ApiTags('products')
@ApiBearerAuth()
@Controller('products/forma')
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
export class FormaController {
  constructor(private readonly forma: FormaService, private readonly storage: StorageService) {}

  @Post('files/upload-url')
  @ApiOperation({ summary: 'Get an upload link for a supporting document (PDF, image, Excel or Word, 10 MB)' })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: FormaUploadUrlDto) {
    if (!FILE_TYPES.includes(fileExtensionOf(dto.filename))) throw new BadRequestException('Upload a PDF, JPG, PNG, XLSX or DOCX file.');
    if (dto.sizeBytes > FILE_MAX_BYTES) throw new BadRequestException('The file must be 10 MB or smaller.');
    const key = this.storage.generateKey(u.companyId, SLOT, 'documents', dto.filename);
    return ok(await this.storage.getUploadUrl(key, 'application/octet-stream', dto.sizeBytes));
  }

  @Post('files')
  @ApiOperation({ summary: 'Check an uploaded supporting document' })
  async saveFile(@CurrentUser() u: AuthenticatedUser, @Body() dto: FormaFileDto) {
    assertStorageKeyOwnedBy(dto.storageKey, u.companyId, SLOT, ['documents']);
    await verifyUploadedSize(this.storage, dto.storageKey, FILE_MAX_BYTES, { noun: 'file', before: 'saving', limitFor: 'a supporting document' });
    return ok({ storageKey: dto.storageKey });
  }

  @Get('files/url')
  @ApiOperation({ summary: 'Get a short-lived download link for a supporting document' })
  async fileUrl(@CurrentUser() u: AuthenticatedUser, @Query('key') key: string, @Query('name') name: string) {
    // A repeated query parameter arrives as a list.
    if (typeof key !== 'string' || (name !== undefined && typeof name !== 'string')) throw new BadRequestException('Invalid file request.');
    assertStorageKeyOwnedBy(key, u.companyId, SLOT, ['documents']);
    // Pictures are read in place (the report shows them); everything else is sent as a download.
    const picture = ['jpg', 'jpeg', 'png'].includes(fileExtensionOf(key));
    return ok({ url: picture ? await this.storage.getReadUrl(key) : await this.storage.getDownloadUrl(key, name || 'document') });
  }

  @Get('release')
  @ApiOperation({ summary: 'Current FORMA release, or null when none is published' })
  async release() {
    return ok(await this.forma.release());
  }

  @Get('download')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Download the current FORMA release (zip)' })
  async download(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { release, stream } = await this.forma.open();
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Checksum-SHA256': release.sha256,
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(stream, {
      type: 'application/zip',
      disposition: `attachment; filename="${release.fileName}"`,
      length: release.sizeBytes,
    });
  }
}
