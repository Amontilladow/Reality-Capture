import { Body, Controller, Get, HttpCode, Param, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ok } from '../../common/http/ok-response';
import { ConvertService } from './convert.service';
import { GetConvertUploadUrlDto, RunConversionDto } from './dto/convert.dto';

// Magical converter (Toolbox): open to every signed-in user, like Share files (Moe, 21 Dec 2026: "add that github
// property to toolbox"). Files belong to the person converting them; nothing is shared or kept.
@ApiTags('tools')
@ApiBearerAuth()
@Controller('tools/convert')
export class ConvertController {
  constructor(private readonly svc: ConvertService) {}

  @Get('formats')
  @ApiOperation({ summary: 'Every format the converter knows, and whether it is installed' })
  async formats() {
    return ok(await this.svc.listFormats());
  }

  @Get('targets/:formatId')
  @ApiOperation({ summary: 'What one format can be converted to on the server' })
  async targets(@Param('formatId') formatId: string) {
    return ok(await this.svc.getTargets(formatId));
  }

  @Post('upload-url')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Get a presigned URL to upload one file for conversion' })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: GetConvertUploadUrlDto) {
    return ok(await this.svc.getUploadUrl(u.companyId, u.id, dto.filename, dto.declaredSizeBytes));
  }

  // Answers with the converted file itself (or a ZIP when one file became several, e.g. one picture per PDF page).
  @Post('run')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Convert an uploaded file and download the result' })
  async run(@CurrentUser() u: AuthenticatedUser, @Body() dto: RunConversionDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.svc.convert(u.companyId, u.id, dto);
    const ascii = out.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
    res.set({
      'Content-Type': out.contentType,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
      'X-Convert-Filename': encodeURIComponent(out.filename),
      'X-Convert-Files': String(out.files),
      'Access-Control-Expose-Headers': 'X-Convert-Filename, X-Convert-Files',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(out.body);
  }
}
