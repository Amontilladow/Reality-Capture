import { Body, Controller, Get, HttpCode, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ok } from '../../common/http/ok-response';
import { PdfForgeService } from './pdf-forge.service';
import { GetPdfForgeUploadUrlDto, RunPdfForgeDto } from './dto/pdf-forge.dto';

// PDF Forge (Toolbox): open to every signed-in user, like the Magical converter and Share files (Moe, 26 Dec 2026:
// "Can we add this to toolbox in m4os"). Files belong to the person editing them; nothing is shared or kept.
@ApiTags('tools')
@ApiBearerAuth()
@Controller('tools/pdf')
export class PdfForgeController {
  constructor(private readonly svc: PdfForgeService) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether PDF Forge is installed on the server, and its tools' })
  async status() {
    return ok(await this.svc.getStatus());
  }

  @Post('upload-url')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Get a presigned URL to upload one file for PDF Forge' })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: GetPdfForgeUploadUrlDto) {
    return ok(await this.svc.getUploadUrl(u.companyId, u.id, dto.filename, dto.declaredSizeBytes));
  }

  // Answers with the new file itself (a PDF, a Word file, a ZIP of page pictures) or, for the checking tools,
  // with JSON straight from the program.
  @Post('run')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Run one PDF Forge tool on uploaded files and download the result' })
  async run(@CurrentUser() u: AuthenticatedUser, @Body() dto: RunPdfForgeDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.svc.run(u.companyId, u.id, dto);
    const ascii = out.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
    res.set({
      'Content-Type': out.contentType,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
      'X-Pdf-Filename': encodeURIComponent(out.filename),
      'X-Pdf-Files': String(out.files),
      'Access-Control-Expose-Headers': 'X-Pdf-Filename, X-Pdf-Files',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(out.body);
  }
}
