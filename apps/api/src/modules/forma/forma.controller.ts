import { Controller, Get, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ok } from '../../common/http/ok-response';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { FormaService } from './forma.service';

// The platform owner's alone while FORMA is being tested (owner, 1 Jan 2027); hidden (404) from everyone else.
@ApiTags('products')
@ApiBearerAuth()
@Controller('products/forma')
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
export class FormaController {
  constructor(private readonly forma: FormaService) {}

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
