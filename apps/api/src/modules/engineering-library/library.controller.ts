import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';
import { LibraryService } from './library.service';
import {
  AddLibraryVersionDto, CreateLibraryCategoryDto, LibraryUploadUrlDto, ListLibraryQueryDto,
  RegisterLibraryDocumentDto, UpdateLibraryDocumentDto,
} from './dto/library.dto';

// Engineering Library. Team routes are open to authorized project team members (checked in LibraryService and
// again by tenant RLS). Routes marked @PlatformOwnerOnly() are exclusive to the verified Platform Owner: no
// role (Company Admin, Project Manager, BIM Manager, ...) grants them. There is intentionally NO route that
// accepts file content for an existing document from a team member, and no PUT.
@ApiTags('engineering-library')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@Controller('library')
export class LibraryController {
  constructor(private readonly svc: LibraryService, private readonly owner: PlatformOwnerService) {}

  @Get('categories')
  async categories(@CurrentUser() u: AuthenticatedUser) { return { data: await this.svc.listCategories(u), error: null }; }

  @Post('categories') @PlatformOwnerOnly()
  async createCategory(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateLibraryCategoryDto) {
    return { data: await this.svc.createCategory(u, dto), error: null };
  }

  @Get('usage')
  async usage(@CurrentUser() u: AuthenticatedUser) { return { data: await this.svc.usage(u), error: null }; }

  @Post('upload-url') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Presigned upload to a temporary key; the file becomes a document only after registration' })
  async uploadUrl(@CurrentUser() u: AuthenticatedUser, @Body() dto: LibraryUploadUrlDto) {
    return { data: await this.svc.getUploadUrl(u, dto), error: null };
  }

  @Post('documents')
  async register(@CurrentUser() u: AuthenticatedUser, @Body() dto: RegisterLibraryDocumentDto) {
    return { data: await this.svc.register(u, dto), error: null };
  }

  @Get('documents')
  async list(@CurrentUser() u: AuthenticatedUser, @Query() q: ListLibraryQueryDto) {
    const r = await this.svc.list(u, q, await this.owner.isPlatformOwner(u));
    return { data: r.data, meta: { page: r.page, perPage: r.perPage, total: r.total, totalPages: r.totalPages }, error: null };
  }

  @Get('documents/:id')
  async get(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.get(u, id), error: null }; }

  @Get('documents/:id/download-url') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async download(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Query('version') versionRaw?: string) {
    // Parsed by hand: this Nest version's ParseIntPipe rejects an omitted optional value.
    if (versionRaw !== undefined && !/^[1-9][0-9]{0,6}$/.test(versionRaw)) throw new BadRequestException('version must be a positive whole number.');
    return { data: await this.svc.downloadUrl(u, id, versionRaw === undefined ? undefined : Number(versionRaw)), error: null };
  }

  @Get('documents/:id/history')
  async history(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.history(u, id), error: null }; }

  // Rename / metadata only. The DTO has no content, key or ownership fields and unknown fields are rejected.
  @Patch('documents/:id')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLibraryDocumentDto) {
    return { data: await this.svc.updateMetadata(u, id, dto), error: null };
  }

  @Post('documents/:id/versions') @PlatformOwnerOnly()
  async addVersion(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddLibraryVersionDto) {
    return { data: await this.svc.addVersion(u, id, dto), error: null };
  }

  @Delete('documents/:id') @PlatformOwnerOnly() @HttpCode(200)
  async remove(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.softDelete(u, id), error: null }; }

  @Post('documents/:id/restore') @PlatformOwnerOnly() @HttpCode(200)
  async restore(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.restore(u, id), error: null }; }

  @Delete('documents/:id/permanent') @PlatformOwnerOnly() @HttpCode(200)
  async erase(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.erase(u, id), error: null }; }
}
