import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Query, Res, HttpCode, HttpStatus, StreamableFile } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { RfisService } from './rfis.service';
import { RfiExportService } from './rfi-export.service';
import { CreateRfiDto } from './dto/create-rfi.dto';
import { UpdateRfiDto } from './dto/update-rfi.dto';
import { RfiAttachmentUploadUrlDto } from './dto/rfi-attachment-upload-url.dto';
import { AddRfiAttachmentDto } from './dto/add-rfi-attachment.dto';
import { RequestClarificationDto } from './dto/request-clarification.dto';
import { RespondToRfiDto } from './dto/respond-to-rfi.dto';
import { AddRfiCommentDto } from './dto/add-rfi-comment.dto';
import { DecideReviewDto } from './dto/decide-review.dto';
import { CloseRfiDto } from './dto/close-rfi.dto';
import { UpsertRfiNoticeLetterDto } from './dto/upsert-rfi-notice-letter.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';

@ApiTags('rfis')
@ApiBearerAuth()
@Controller('projects/:projectId/rfis')
export class RfisController {
  constructor(private readonly svc: RfisService, private readonly exports: RfiExportService) {}

  // Previously ungated (any authenticated project member could create an
  // RFI): the owner's org-category matrix explicitly scopes RFI creation
  // to Construction Team/Document Control/Subcontractor (and Engineering
  // Manager, always), so Management/Engineering Team/QAQC Team members
  // without one of those categories are now a real, new restriction
  // here. No fallbackPermissions; there was never a discretionary grant
  // specifically for "create an RFI" to preserve.
  @Post()
  @RequireCategoryAction('rfis', 'create')
  @ApiOperation({ summary: 'Create a new RFI' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateRfiDto) {
    return { data: await this.svc.create(u.companyId, pid, u.id, dto), error: null };
  }

  @Get()
  @ApiOperation({ summary: 'List RFIs with filtering and pagination' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query() query: PaginationQuery & {
      status?: string; priority?: string; discipline?: string;
      costImpactLevel?: string; timeImpactLevel?: string; assignedTo?: string;
      dateFrom?: string; dateTo?: string; view?: 'main' | 'subcontractor'; origin?: string;
    },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query, u.id);
    return paginatedResponse(result);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get RFI count summary' })
  async getSummary(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query('view') view?: 'main' | 'subcontractor',
  ) {
    return { data: await this.svc.getSummary(u.companyId, pid, view, u.id), error: null };
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.findOne(u.companyId, pid, id, u.id), error: null };
  }

  // The one binary-response endpoint in this API; every other controller
  // returns the standard { data, error } JSON envelope. StreamableFile +
  // a passthrough Response (for the dynamic filename) is NestJS's standard
  // way to do this, not a workaround.
  @Get(':id/pdf')
  @ApiOperation({ summary: 'Download this RFI as a formatted PDF' })
  async downloadPdf(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generatePdf(u.companyId, pid, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  // Same-origin counterpart to :id/pdf's server-side image fetch, for the
  // browser-side XLS export (apps/web/src/lib/rfi-xls.ts). Returns the
  // project logo/stamp and each of the 5 organization logos as base64 so
  // the browser never has to fetch() an S3 presigned URL directly (which
  // requires bucket CORS headers the browser strictly enforces, unlike
  // Node's fetch() or a plain <img src>). No @RequireProjectPermission;
  // same as :id and :id/pdf above, gated only by the global auth guard +
  // this RFI's own company/project scoping.
  @Get(':id/export-assets')
  @ApiOperation({ summary: "Get this RFI's project/organization logo images as base64, for the browser-side XLS export" })
  async getExportAssets(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.exports.getExportAssets(u.companyId, pid, id), error: null };
  }

  @Patch(':id')
  @RequireCategoryAction('rfis', 'edit', 'manage_project_records')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateRfiDto) {
    return { data: await this.svc.update(u.companyId, pid, id, u.id, dto), error: null };
  }

  @Delete(':id')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  async delete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.delete(u.companyId, pid, id), error: null };
  }

  @Post('bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  async bulkDelete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return { data: await this.svc.bulkDelete(u.companyId, pid, dto.ids), error: null };
  }

  // ── Attachments ───────────────────────────────────────────────────────────
  // manage_project_records OR raise_rfis; the latter is held automatically
  // by the 'subcontractor' project role (see ProjectAuthorizationService),
  // so a subcontractor can attach evidence to their own RFI without the
  // full manage_project_records grant. SubcontractorRfiAccessGuard enforces
  // "their own RFI only" (raise_rfis alone doesn't scope by record) for any
  // restricted project role, before this permission check is even reached.
  @Post(':id/attachments/upload-url')
  @RequireProjectPermission('manage_project_records', 'raise_rfis')
  @ApiOperation({ summary: 'Get a presigned URL for uploading a supporting file (drawing, photo, calc sheet)' })
  async getAttachmentUploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: RfiAttachmentUploadUrlDto,
  ) {
    return { data: await this.svc.getAttachmentUploadUrl(u.companyId, pid, dto), error: null };
  }

  @Post(':id/attachments')
  @RequireProjectPermission('manage_project_records', 'raise_rfis')
  @ApiOperation({ summary: 'Register an uploaded file as an RFI attachment' })
  async addAttachment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: AddRfiAttachmentDto,
  ) {
    return { data: await this.svc.addAttachment(u.companyId, pid, id, u.id, dto), error: null };
  }

  @Get(':id/attachments')
  @ApiOperation({ summary: 'List this RFI\'s attachments' })
  async getAttachments(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.getAttachments(u.companyId, pid, id), error: null };
  }

  @Delete(':id/attachments/:attachmentId')
  @RequireProjectPermission('manage_project_records', 'raise_rfis')
  @HttpCode(HttpStatus.OK)
  async deleteAttachment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return { data: await this.svc.deleteAttachment(u.companyId, pid, id, attachmentId), error: null };
  }

  // ── Workflow ─────────────────────────────────────────────────────────────
  // Deliberately NOT @RequireProjectPermission-gated; the RFI's own
  // creator must be able to submit it even with no grant. Authorization
  // (creator OR manage_rfis OR project_lead OR super_admin) happens inside
  // RfisService.submit() itself, which the route-level guard can't express.
  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit a draft RFI (creator, manage_rfis grant, project lead, or super admin)' })
  async submit(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.submit(u.companyId, pid, id, u.id, u.companyRole), error: null };
  }

  @Post(':id/request-clarification')
  @RequireCategoryAction('rfis', 'approve', 'manage_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send an RFI back to its creator for clarification' })
  async requestClarification(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: RequestClarificationDto,
  ) {
    return { data: await this.svc.requestClarification(u.companyId, pid, id, u.id, dto), error: null };
  }

  @Post(':id/respond')
  @RequireCategoryAction('rfis', 'approve', 'manage_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record the formal response to an RFI' })
  async respond(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: RespondToRfiDto,
  ) {
    return { data: await this.svc.respond(u.companyId, pid, id, u.id, dto), error: null };
  }

  // Phase 2 RBAC: gated on manage_rfis OR the narrower approve_rfis; the
  // PMC/client reviewer doing sign-off doesn't need the full manage_rfis
  // grant (which also lets its holder answer/close RFIs directly); either
  // permission is accepted so nothing already holding manage_rfis loses
  // access.
  @Post(':id/submit-for-review')
  @RequireCategoryAction('rfis', 'approve', 'manage_rfis', 'approve_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a responded RFI to a stakeholder for review (PMC/client sign-off)' })
  async submitForReview(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.submitForReview(u.companyId, pid, id, u.id), error: null };
  }

  // Same manage_rfis OR approve_rfis gate as submit-for-review above; this
  // is the actual approve/reject decision of that same PMC/client review.
  @Post(':id/decide-review')
  @RequireCategoryAction('rfis', 'approve', 'manage_rfis', 'approve_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve (closes the RFI) or reject (sends it back for clarification) a review' })
  async decideReview(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: DecideReviewDto,
  ) {
    return { data: await this.svc.decideReview(u.companyId, pid, id, u.id, dto), error: null };
  }

  // 'close' action; owner's RFI matrix row doesn't list an explicit action
  // for Document Control, but their own worked lifecycle example in the same
  // message ("Document Control logs and routes... Document Control closes
  // (X)") explicitly assigns this to them; see CATEGORY_PERMISSION_MATRIX's
  // own comment in org-permission.types.ts for the full note.
  @Post(':id/close')
  @RequireCategoryAction('rfis', 'close', 'manage_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close an RFI' })
  async close(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: CloseRfiDto,
  ) {
    return { data: await this.svc.close(u.companyId, pid, id, u.id, dto.organizationSlot), error: null };
  }

  // ── Drawing impact follow-up ─────────────────────────────────────────────
  // Same gate as the general RFI field edits (@Patch(':id') above); see
  // RfisService.markDrawingApplied()'s own comment for why this is a
  // records-update action rather than an RFI-workflow transition.
  @Post(':id/drawing-update/mark-applied')
  @RequireCategoryAction('rfis', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark this RFI\'s drawing update as applied' })
  async markDrawingApplied(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.markDrawingApplied(u.companyId, pid, id, u.id), error: null };
  }

  @Post(':id/drawing-update/mark-not-applied')
  @RequireCategoryAction('rfis', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Correct a mistaken "applied" mark on this RFI\'s drawing update' })
  async markDrawingNotApplied(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.markDrawingNotApplied(u.companyId, pid, id, u.id), error: null };
  }

  @Post(':id/drawing-update/mark-sent-to-site')
  @RequireCategoryAction('rfis', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark this RFI\'s drawing/model update as sent to the site team' })
  async markDrawingSentToSite(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.markDrawingSentToSite(u.companyId, pid, id, u.id), error: null };
  }

  @Post(':id/drawing-update/mark-not-sent-to-site')
  @RequireCategoryAction('rfis', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Correct a mistaken "sent to site" mark on this RFI\'s drawing/model update' })
  async markDrawingNotSentToSite(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.markDrawingNotSentToSite(u.companyId, pid, id, u.id), error: null };
  }

  // manage_rfis, not manage_project_records; see RfisService.remindDrawingUpdate()'s
  // own comment for why this gate diverges from the two routes above.
  @Post(':id/remind-drawing-update')
  @RequireProjectPermission('manage_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send an in-app reminder to the drawing update owner (or assignee) for this RFI' })
  async remindDrawingUpdate(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.remindDrawingUpdate(u.companyId, pid, id, u.id), error: null };
  }

  @Post(':id/reopen')
  @RequireCategoryAction('rfis', 'close', 'manage_rfis')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen a closed RFI' })
  async reopen(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.reopen(u.companyId, pid, id, u.id), error: null };
  }

  // ── Comments ─────────────────────────────────────────────────────────────
  @Post(':id/comments')
  @ApiOperation({ summary: 'Add a free-text clarification comment to an RFI' })
  async addComment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: AddRfiCommentDto,
  ) {
    return { data: await this.svc.addComment(u.companyId, pid, id, u.id, dto), error: null };
  }

  @Get(':id/comments')
  @ApiOperation({ summary: "List this RFI's clarification comments" })
  async getComments(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.getComments(u.companyId, pid, id), error: null };
  }

  // ── Notice Letters ───────────────────────────────────────────────────────
  // Ungated read, same as :id/:id/pdf above; company/project scoping via
  // the query itself is the only check.
  @Get(':id/letter')
  @ApiOperation({ summary: 'Get this RFI\'s notice letter draft, if any' })
  async getNoticeLetter(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.getNoticeLetter(u.companyId, pid, id), error: null };
  }

  @Put(':id/letter')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Create or update this RFI\'s notice letter draft' })
  async upsertNoticeLetter(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: UpsertRfiNoticeLetterDto,
  ) {
    return { data: await this.svc.upsertNoticeLetter(u.companyId, pid, id, u.id, dto), error: null };
  }

  @Post(':id/letter/share')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Share this RFI\'s notice letter with its recipient via internal messaging' })
  async shareNoticeLetter(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return { data: await this.svc.shareNoticeLetter(u.companyId, pid, id, u.id), error: null };
  }

  // Binary-response endpoint, same StreamableFile + passthrough Response
  // convention as :id/pdf above. Ungated read.
  @Get(':id/letter/pdf')
  @ApiOperation({ summary: 'Download this RFI\'s notice letter as a formatted PDF' })
  async downloadNoticeLetterPdf(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generateNoticeLetterPdf(u.companyId, pid, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }
}
