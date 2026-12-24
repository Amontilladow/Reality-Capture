import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';
import { ok } from '../../../common/http/ok-response';
import { EdarService } from './edar.service';
import {
  EdarBulkDto,
  EdarAssignDto, EdarEvidenceAttachDto, EdarEvidenceUploadDto, EdarExternalApprovalDto, EdarJustificationDto, EdarNoteDto,
  EdarReasonDto, EdarRegisterCommentsDto, EdarRespondDto, EdarReviewerDto, EdarSettingsDto, EdarSubmitDto, EdarVerifyDto,
} from './edar.dto';

// Engineering Drawing Assurance & Release, inside the Projects Documents Hub (Site Drawings). Own path, so none of these
// routes can collide with SiteDrawingsController's GET ':id'. Submissions and comment registration use the Drawings
// category's existing 'create' action (the Document Controller's upload right); every review, assignment, verification
// and release decision is checked in the service against the engineering reviewer roles, never against 'create'.
@ApiTags('engineering-review')
@ApiBearerAuth()
@Controller('projects/:projectId/engineering-review')
export class EdarController {
  constructor(private readonly edar: EdarService) {}

  @Get('settings')
  @ApiOperation({ summary: 'Project engineering review settings: what Code A and B mean, SLA and working hours, default reviewer' })
  async getSettings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.edar.getSettings(u.companyId, pid));
  }

  @Put('settings')
  @ApiOperation({ summary: 'Change the project engineering review settings (reviewers and company admins)' })
  async putSettings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarSettingsDto) {
    return ok(await this.edar.updateSettings(u, pid, dto as never));
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Engineering review dashboard: pending, overdue, open actions, verification, on hold, released, by discipline' })
  async dashboard(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.edar.dashboard(u, pid));
  }

  @Get('people')
  @ApiOperation({ summary: 'Responsible reviewers and assignable engineers on this project' })
  async people(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.edar.people(u, pid));
  }

  @Get('reconciliation')
  @ApiOperation({ summary: 'Release reconciliation: every current Site Drawing of the company by M4 release status (migration validation)' })
  async reconciliation(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.edar.reconciliation(u));
  }

  @Post('submit')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Document Controller: submit drawings with consultant status A/B and comments for M4 engineering review (starts the 24 h SLA)' })
  async submit(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarSubmitDto) {
    return ok(await this.edar.submit(u, pid, dto));
  }

  @Post('comments')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register consultant comments against drawings already in the register (drawing or package level)' })
  async registerComments(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarRegisterCommentsDto) {
    return ok(await this.edar.registerComments(u, pid, dto.comments, dto.packageLabel));
  }

  @Get('drawings/:drawingId')
  @ApiOperation({ summary: 'A drawing\'s engineering review: cycle, comments and actions, verification, release history, events' })
  async getDrawingReview(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string) {
    return ok(await this.edar.getDrawingReview(u, pid, id));
  }

  @Post('drawings/:drawingId/start')
  async start(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string) {
    return ok(await this.edar.startReview(u, pid, id));
  }

  @Patch('drawings/:drawingId/reviewer')
  @ApiOperation({ summary: 'Reassign the responsible reviewer (the SLA clock is not reset)' })
  async reviewer(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarReviewerDto) {
    return ok(await this.edar.setReviewer(u, pid, id, dto.reviewerId));
  }

  @Post('drawings/:drawingId/release')
  @ApiOperation({ summary: 'Issue the M4 Engineering Release (all mandatory actions closed and verified)' })
  async release(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarNoteDto) {
    return ok(await this.edar.release(u, pid, id, dto.note));
  }

  @Post('bulk')
  @ApiOperation({ summary: 'Start review, release, hold or resume many drawings at once; each drawing is checked on its own' })
  async bulk(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarBulkDto) {
    return ok(await this.edar.bulk(u, pid, dto.drawingIds, dto.action, dto.reason, dto.note));
  }

  @Post('drawings/:drawingId/hold')
  async hold(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarReasonDto) {
    return ok(await this.edar.hold(u, pid, id, dto.reason, dto.clarification));
  }

  @Post('drawings/:drawingId/resume')
  async resume(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarNoteDto) {
    return ok(await this.edar.resume(u, pid, id, dto.note));
  }

  @Post('drawings/:drawingId/reopen')
  @ApiOperation({ summary: 'Withdraw a release and take the revision back into review (the release record is kept, invalidated)' })
  async reopen(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarReasonDto) {
    return ok(await this.edar.reopen(u, pid, id, dto.reason));
  }

  @Post('actions/assign')
  async assign(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarAssignDto) {
    return ok(await this.edar.assign(u, pid, dto));
  }

  @Post('actions/:actionId/respond')
  async respond(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarRespondDto) {
    return ok(await this.edar.respond(u, pid, id, dto.responseText, Boolean(dto.submitForVerification)));
  }

  @Post('actions/:actionId/verify')
  async verify(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarVerifyDto) {
    return ok(await this.edar.verify(u, pid, id, dto.decision, dto.note));
  }

  @Post('actions/:actionId/close-no-change')
  async closeNoChange(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarJustificationDto) {
    return ok(await this.edar.closeNoChange(u, pid, id, dto.justification));
  }

  @Post('actions/:actionId/external-approval')
  async externalApproval(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarExternalApprovalDto) {
    return ok(await this.edar.setExternalApproval(u, pid, id, dto.status, dto.ref));
  }

  @Post('actions/:actionId/evidence-upload-url')
  async evidenceUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarEvidenceUploadDto) {
    return ok(await this.edar.getEvidenceUploadUrl(u, pid, id, dto.filename));
  }

  @Post('actions/:actionId/evidence')
  async attachEvidence(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarEvidenceAttachDto) {
    return ok(await this.edar.attachEvidence(u, pid, id, dto));
  }

  @Get('evidence/:evidenceId/url')
  async evidenceUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('evidenceId') id: string) {
    return ok(await this.edar.getEvidenceUrl(u, pid, id));
  }
}
