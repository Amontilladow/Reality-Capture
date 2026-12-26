import {
  Controller, Get, Post, Patch, Delete, Body, Param, HttpCode, HttpStatus, Res, StreamableFile, BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { IssuesService } from './issues.service';
import { IssueRemindersService } from './issue-reminders.service';
import { IssueDashboardService } from './issue-dashboard.service';
import { IssueExportService } from './issue-export.service';
import { CreateIssueDto } from './dto/create-issue.dto';
import { UpdateIssueDto } from './dto/update-issue.dto';
import { AddActivityDto } from './dto/add-activity.dto';
import { AddCaptureToIssueDto } from './dto/add-capture-to-issue.dto';
import { ForwardIssueDto } from './dto/forward-issue.dto';
import { SubmitCorrectiveActionDto } from './dto/submit-corrective-action.dto';
import { VerifyIssueDto } from './dto/verify-issue.dto';
import { ForceStatusDto } from './dto/force-status.dto';
import { BulkCloseIssuesDto } from './dto/bulk-close-issues.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { BulkExportIssuesDto } from './dto/bulk-export-issues.dto';
import { BroadcastReminderDto } from './dto/broadcast-reminder.dto';
import { UserReminderDto } from './dto/user-reminder.dto';
import { WarnUserDto } from './dto/warn-user.dto';
import { ScheduleIssueReminderDto } from './dto/schedule-issue-reminder.dto';
import { IssueAttachmentUploadUrlDto } from './dto/issue-attachment-upload-url.dto';
import { AddIssueAttachmentDto } from './dto/add-issue-attachment.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ListQuery } from '../../common/decorators/list-query.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';

@ApiTags('issues')
@ApiBearerAuth()
@Controller('projects/:projectId/issues')
export class IssuesController {
  constructor(
    private readonly svc: IssuesService,
    private readonly exports: IssueExportService,
    private readonly reminders: IssueRemindersService,
    private readonly dashboard: IssueDashboardService,
  ) {}

  // Previously ungated: the owner's org-category matrix scopes issue
  // creation to Construction Team/Engineering Team/QAQC Team/Subcontractor
  // (and Engineering Manager, always); Management/Document Control are now
  // restricted here. No fallbackPermissions; no discretionary
  // grant for "create an issue" existed to preserve.
  @Post()
  @RequireCategoryAction('issues_snags', 'create')
  @ApiOperation({ summary: 'Create a new issue' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateIssueDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Post('screenshot-upload-url')
  @ApiOperation({ summary: 'Get a presigned URL for uploading a BIM-viewer view-state screenshot, before creating an issue' })
  async getScreenshotUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getScreenshotUploadUrl(u.companyId, pid));
  }

  @Get()
  @ApiOperation({ summary: 'List issues with filtering, search, and pagination' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery('overdue', 'myIssues', 'openOnly') query: PaginationQuery & {
      status?: string; priority?: string; buildingId?: string; levelId?: string;
      overdue?: boolean; myIssues?: boolean; openOnly?: boolean;
    },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query, u.id);
    return paginatedResponse(result);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get issue count summary by status and priority' })
  async getSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.dashboard.getSummary(u.companyId, pid));
  }

  // Declared before ':id' (like 'summary') so the router doesn't read it as an id.
  @Get('dashboard')
  @Roles('engineering_manager')
  @ApiOperation({ summary: 'Manager dashboard: status and priority counts and per-person figures over every issue in the project' })
  async getDashboard(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.dashboard.getDashboard(u.companyId, pid));
  }

  // ── Bulk close (ticket 2b) ──────────────────────────────────────────────
  // Declared before ':id' below (like 'summary' above it) so it isn't
  // swallowed by the ':id' param route.
  // Gate: IssuesService.bulkClose(): only a permitted approver (isPermittedApprover: role weight, the operational
  // close roles, the issues_snags 'close' category or a manage_issues grant) closes anything; anyone else gets nothing
  // closed. That rule ORs a weight threshold with a project grant, which no single route decorator can express.
  @Post('bulk-close')
  @ApiOperation({ summary: 'Close multiple issues at once (only ones the caller created, unless admin)' })
  async bulkClose(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkCloseIssuesDto) {
    return ok(await this.svc.bulkClose(u.companyId, pid, u.id, u.companyRole, dto));
  }

  // ── Bulk export; a ZIP of each selected issue's own PDF/XLS, same
  // binary-response pattern as :id/pdf and :id/xls above. POST (not GET)
  // since the selection is a list of ids, not a single query param.
  @Post('bulk-export/pdf')
  @ApiOperation({ summary: 'Download a ZIP of each selected issue as its own separate PDF' })
  async bulkExportPdf(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: BulkExportIssuesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generateBulkPdf(u.companyId, pid, dto.issueIds);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }

  @Post('bulk-export/xls')
  @ApiOperation({ summary: 'Download a ZIP of each selected issue as its own separate Excel file' })
  async bulkExportXls(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: BulkExportIssuesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generateBulkXls(u.companyId, pid, dto.issueIds);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }

  // ── Reminders (ticket 2b) ────────────────────────────────────────────────
  @Get('reminders')
  @ApiOperation({ summary: 'List sent reminders, most recent first' })
  async listReminders(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @ListQuery() query: PaginationQuery) {
    const result = await this.reminders.listReminders(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Post('reminders/broadcast')
  @Roles('company_admin', 'engineering_manager')
  @ApiOperation({ summary: 'Send a reminder to every open issue in the project' })
  async broadcastReminder(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BroadcastReminderDto) {
    return ok(await this.reminders.broadcastReminder(u.companyId, pid, u.id, dto));
  }

  @Post('reminders/user')
  @Roles('company_admin', 'engineering_manager')
  @ApiOperation({ summary: "Send a reminder for one user's open issues" })
  async userReminder(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: UserReminderDto) {
    return ok(await this.reminders.userReminder(u.companyId, pid, u.id, dto));
  }

  @Post('warn-user')
  @Roles('company_admin', 'engineering_manager')
  @ApiOperation({ summary: "Log a manual warning against one user's overdue issues" })
  async warnUser(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: WarnUserDto) {
    return ok(await this.reminders.warnUser(u.companyId, pid, u.id, dto));
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    // Opening the detail as the current assignee moves the issue to UNDER REVIEW (once). Lists never reach this route.
    await this.svc.markOpenedByAssignee(u.companyId, pid, id, u.id).catch(() => false);
    const issue = await this.svc.findOne(u.companyId, pid, id, u.id);
    const actions = await this.svc.getViewerActions(u.companyId, pid, issue, u.id, u.companyRole);
    return ok({ ...issue, viewerActions: actions });
  }

  // The one binary-response pair in this controller; same StreamableFile +
  // passthrough Response pattern rfis.controller.ts's :id/pdf uses.
  @Get(':id/pdf')
  @ApiOperation({ summary: 'Download this issue as a formatted PDF, with every attachment printed as appendix pages' })
  async downloadPdf(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generatePdf(u.companyId, pid, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }

  @Get(':id/xls')
  @ApiOperation({ summary: 'Download this issue as a formatted Excel workbook, with attachment thumbnails embedded' })
  async downloadXls(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.exports.generateXls(u.companyId, pid, id);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Patch(':id')
  @RequireCategoryAction('issues_snags', 'edit', 'manage_issues')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateIssueDto) {
    return ok(await this.svc.update(u.companyId, pid, id, u.id, dto));
  }

  // ── Close ─────────────────────────────────────────────────────────────────
  // F5: closing requires (a) at least one evidence capture attached and
  // (b) a permitted-approver role (company_admin/engineering_manager);
  // enforced inside IssuesService.close() itself, same as before, so this
  // stays deliberately NOT gated by @RequireProjectPermission at the
  // controller (which the generic PATCH :id above can no longer do at all
  // either way, since UpdateIssueDto rejects 'closed').
  @Post(':id/close')
  @ApiOperation({ summary: 'Close an issue -- requires at least one evidence capture and a permitted approver role (company admin or engineering manager)' })
  async close(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.close(u.companyId, pid, id, u.id, u.companyRole));
  }

  // Gate: IssuesService.delete(): the issue's creator, or a company role weighing at least engineering_manager's.
  // Depends on the record (its creator), so it stays in the service; any route decorator would either let everyone
  // through or shut out creators. Not the same rule as the other record modules' deletes
  // (@RequireProjectPermission('manage_project_records')): see docs/ROLE_PERMISSION_MATRIX.md section 6.
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async delete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.delete(u.companyId, pid, id, u.id, u.companyRole));
  }

  // Gate: the same per-issue rule as delete() above, checked for each id in IssuesService.bulkDelete().
  @Post('bulk-delete')
  @HttpCode(HttpStatus.OK)
  async bulkDelete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return ok(await this.svc.bulkDelete(u.companyId, pid, dto.ids, u.id, u.companyRole));
  }

  @Get(':id/activities')
  async getActivities(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getActivities(u.companyId, pid, id));
  }

  @Post(':id/activities')
  @ApiOperation({ summary: 'Add a comment or activity to an issue' })
  async addActivity(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: AddActivityDto) {
    // The history is an audit trail: clients may only add comments and evidence notes. Status, forward, assignment,
    // verification and close entries are written by the workflow endpoints themselves.
    if (!['comment', 'capture_added'].includes(dto.activityType)) {
      throw new BadRequestException({ code: 'ACTIVITY_TYPE_NOT_ALLOWED', message: 'Only comments can be added by hand; workflow entries are recorded automatically.' });
    }
    return ok(await this.svc.addActivity(u.companyId, pid, id, u.id, dto));
  }

  @Post(':id/captures')
  @ApiOperation({ summary: 'Link an existing capture as evidence for this issue' })
  async addCapture(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() body: AddCaptureToIssueDto,
  ) {
    return ok(await this.svc.addCapture(u.companyId, pid, id, u.id, body.captureId, body.isPrimary, body.caption));
  }

  @Get(':id/evidence')
  @ApiOperation({ summary: 'List the evidence captures attached to this issue (F5 close-out requires at least one)' })
  async getEvidence(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getEvidence(u.companyId, pid, id));
  }

  // ── Forward (ticket 2b) ──────────────────────────────────────────────────
  // Gate: IssuesService.forward(): the current assignee, the creator, or a permitted approver (record-dependent).
  @Post(':id/forward')
  @ApiOperation({ summary: 'Forward (reassign) an issue to another user -- only the current assignee (or an admin) may do this' })
  async forward(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: ForwardIssueDto,
  ) {
    return ok(await this.svc.forward(u.companyId, pid, id, u.id, u.companyRole, dto));
  }

  // ── Corrective action + verification (the closure loop) ─────────────────
  @Post(':id/submit-corrective-action')
  @ApiOperation({ summary: 'The assignee submits the corrective action; the issue becomes PENDING VERIFICATION' })
  async submitCorrectiveAction(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: SubmitCorrectiveActionDto) {
    return ok(await this.svc.submitCorrectiveAction(u.companyId, pid, id, u.id, u.companyRole, dto));
  }

  // Gate: IssuesService.verify(): the issue's original creator only (record-dependent).
  @Post(':id/verify')
  @ApiOperation({ summary: 'Original creator only: RESOLVE (accept) or REOPEN (reject, comment required)' })
  async verify(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: VerifyIssueDto) {
    return ok(await this.svc.verify(u.companyId, pid, id, u.id, dto));
  }

  // ── Scheduled reminders ──────────────────────────────────────────────────
  // Deliberately ungated (no @RequireProjectPermission/@Roles): open to
  // anyone who can view the issue, unlike the admin-only, immediate
  // broadcastReminder()/userReminder() above.
  @Post(':id/schedule-reminder')
  @ApiOperation({ summary: 'Schedule a reminder for this issue\'s assignee at a future date/time' })
  async scheduleReminder(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: ScheduleIssueReminderDto,
  ) {
    return ok(await this.reminders.scheduleReminder(u.companyId, pid, id, u.id, dto));
  }

  @Get(':id/scheduled-reminders')
  @ApiOperation({ summary: 'List this issue\'s pending (not yet fired) scheduled reminders' })
  async listPendingReminders(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.reminders.listPendingReminders(u.companyId, pid, id));
  }

  @Delete(':id/scheduled-reminders/:reminderId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending scheduled reminder before it fires' })
  async cancelScheduledReminder(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Param('reminderId') reminderId: string,
  ) {
    return ok(await this.reminders.cancelScheduledReminder(u.companyId, pid, id, reminderId));
  }

  // ── Admin force-status (ticket 2b) ───────────────────────────────────────
  @Patch(':id/force-status')
  @Roles('company_admin', 'engineering_manager')
  @ApiOperation({ summary: 'Force an issue to any status, bypassing normal transition rules' })
  async forceStatus(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: ForceStatusDto,
  ) {
    return ok(await this.svc.forceStatus(u.companyId, pid, id, u.id, dto));
  }

  // ── Attachments (ticket 2b) ───────────────────────────────────────────────
  // Presigned-PUT pattern, same shape as documents.controller.ts's
  // upload-url + register endpoints.
  @Post(':id/attachments/upload-url')
  @ApiOperation({ summary: 'Get a presigned URL for uploading a file attachment to an issue activity' })
  async getAttachmentUploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: IssueAttachmentUploadUrlDto,
  ) {
    return ok(await this.svc.getAttachmentUploadUrl(u.companyId, pid, dto));
  }

  @Post(':id/attachments')
  @ApiOperation({ summary: 'Register an uploaded file as an issue activity attachment' })
  async addAttachment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: AddIssueAttachmentDto,
  ) {
    return ok(await this.svc.addAttachment(u.companyId, pid, id, u.id, dto));
  }
}

// Element-scoped endpoint: GET /elements/:id/issues
import { Controller as Ctrl2 } from '@nestjs/common';
@ApiTags('issues')
@ApiBearerAuth()
@Ctrl2('elements')
export class ElementIssuesController {
  constructor(private readonly svc: IssuesService) {}

  @Get(':elementId/issues')
  @ApiOperation({ summary: 'Get all open issues for a BIM element' })
  async getByElement(@CurrentUser() u: AuthenticatedUser, @Param('elementId') eid: string) {
    return ok(await this.svc.getByElement(u.companyId, eid));
  }
}

// Flat, project-agnostic lookup; GET /issues/:id. Notifications only carry
// resourceType/resourceId (no projectId), so this is what resolves a
// notification into a real "/projects/:projectId/issues" link.
import { Controller as Ctrl3 } from '@nestjs/common';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
@ApiTags('issues')
@ApiBearerAuth()
@Ctrl3('issues')
export class IssueLookupController {
  constructor(private readonly svc: IssuesService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Look up which project an issue belongs to, by id alone' })
  async lookup(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.svc.lookupProjectForIssue(u.companyId, id));
  }
}