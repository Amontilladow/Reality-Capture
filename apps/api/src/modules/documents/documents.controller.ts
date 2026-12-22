import { Controller, Get, Post, Delete, Body, Param, HttpCode } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { DocumentsService } from './documents.service';
import { CreateDocumentDto } from './dto/create-document.dto';
import { LinkDocumentDto } from './dto/link-document.dto';
import { GetDocumentUploadUrlDto } from './dto/get-upload-url.dto';
import { GenerateDocumentShareDto } from './dto/generate-document-share.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('documents')
@ApiBearerAuth()
@Controller('projects/:projectId/documents')
export class DocumentsController {
  constructor(private readonly svc: DocumentsService) {}

  @Post('upload-url')
  @RequireProjectPermission('manage_project_records')
  async getUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() body: GetDocumentUploadUrlDto) {
    return ok(await this.svc.getUploadUrl(u.companyId, pid, body.filename, body.contentType));
  }

  @Post()
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Register a document (internal upload or external reference)' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateDocumentDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  async findAll(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @ListQuery() query: PaginationQuery & { docType?: string }) {
    const result = await this.svc.findAll(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Post(':id/link')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Link a document to a capture, element, location, or issue' })
  async link(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: LinkDocumentDto) {
    return ok(await this.svc.link(u.companyId, pid, id, u.id, dto));
  }

  // Generating/revoking a public link is gated the same as every other
  // document mutation (manage_project_records): it hands out
  // unauthenticated download access to a real file, same sensitivity class
  // as the RFI/progress-report external links it mirrors.
  @Post(':id/shares')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Generate a public, expiring share link for a document -- for sending it outside the company without Dropbox/WeTransfer' })
  async createShare(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: GenerateDocumentShareDto) {
    return ok(await this.svc.createShare(u.companyId, pid, id, u.id, dto));
  }

  @Get(':id/shares')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'List share links generated for this document' })
  async listShares(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.listShares(u.companyId, pid, id));
  }

  @Delete(':id/shares/:shareId')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke a document share link immediately' })
  async revokeShare(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('shareId') shareId: string) {
    return ok(await this.svc.revokeShare(u.companyId, pid, id, shareId, u.id));
  }
}

// ── Public, unauthenticated side ────────────────────────────────────────────
// Prefixed distinctly (public/documents/:token) from every
// @RequireProjectPermission-guarded route above, same separation as
// rfi-external-access.controller.ts's and progress-reports.controller.ts's
// own public controllers. The token itself is the only credential; there is
// no request.user on this route.
@ApiTags('documents')
@Controller('public/documents/:token')
// Token-only, unauthenticated: tighter than the 100/min default.
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class DocumentsPublicController {
  constructor(private readonly svc: DocumentsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'View/download a document via its public share link' })
  async getByToken(@Param('token') token: string) {
    return ok(await this.svc.getByToken(token));
  }
}