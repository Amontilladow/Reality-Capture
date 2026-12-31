import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { EDAR_ASSIGN_REVIEWER_ROLES, EDAR_REVIEWER_COMPANY_ROLES, type AuthenticatedUser, type CompanyRole } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';
import { RequireExactRoles } from '../../../common/decorators/require-exact-roles.decorator';
import { ok } from '../../../common/http/ok-response';
import { EdarService } from './edar.service';
import {
  EdarBulkDto,
  EdarAssignDto, EdarEvidenceAttachDto, EdarEvidenceUploadDto, EdarExternalApprovalDto, EdarJustificationDto, EdarNoteDto,
  EdarReasonDto, EdarAssignReviewerDto, EdarRegisterCommentsDto, EdarRespondDto, EdarSettingsDto, EdarSubmitDto, EdarVerifyDto,
} from './edar.dto';

// Who may change the engineering review settings: the engineering reviewers plus company administrators and above by
// role weight (EdarService's canManageEdar). Today only company_admin and super_admin weigh company_admin's 90 or more,
// and super_admin is already a reviewer, so the explicit list below is that same set (edar.controller.spec.ts checks it
// against every company role).
export const EDAR_SETTINGS_ROLES: readonly CompanyRole[] = [...EDAR_REVIEWER_COMPANY_ROLES, 'company_admin'];

// Engineering Drawing Assurance & Release, inside the Projects Documents Hub (Site Drawings). Own path, so none of these
// routes can collide with SiteDrawingsController's GET ':id'. Submissions and comment registration use the Drawings
// category's existing 'create' action (the Document Controller's upload right); every review, assignment, verification
// and release decision needs an engineering reviewer role, never 'create'.
//
// Gates: where the rule depends on the caller's role alone (reviewer decisions, settings), it is on the route with
// @RequireExactRoles so the route table shows it, and EdarService checks the same rule again (assertReviewer,
// canManageEdar) as defence in depth. Where it depends on the record (the action's assigned engineer may respond, record
// the external approval and attach evidence; a verifier may not be the person who rectified), the check stays in the
// service only, because no route decorator can see the record.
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
  @RequireExactRoles(...EDAR_SETTINGS_ROLES)
  @ApiOperation({ summary: 'Change the project engineering review settings (reviewers and company admins)' })
  async putSettings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarSettingsDto) {
    return ok(await this.edar.updateSettings(u, pid, dto));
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
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  async start(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string) {
    return ok(await this.edar.startReview(u, pid, id));
  }

  @Post('drawings/:drawingId/reviewer')
  @RequireExactRoles(...EDAR_ASSIGN_REVIEWER_ROLES)
  @ApiOperation({ summary: 'Name a cover reviewer when the responsible person is unavailable (Technical Manager, super admin)' })
  async assignReviewer(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarAssignReviewerDto) {
    return ok(await this.edar.assignReviewer(u, pid, id, dto.reviewerId));
  }

  @Post('drawings/:drawingId/release')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  @ApiOperation({ summary: 'Issue the M4 Engineering Release (all mandatory actions closed and verified)' })
  async release(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarNoteDto) {
    return ok(await this.edar.release(u, pid, id, dto.note));
  }

  @Post('bulk')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  @ApiOperation({ summary: 'Start review, release, hold or resume many drawings at once; each drawing is checked on its own' })
  async bulk(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarBulkDto) {
    return ok(await this.edar.bulk(u, pid, dto.drawingIds, dto.action, dto.reason, dto.note));
  }

  @Post('drawings/:drawingId/hold')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  async hold(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarReasonDto) {
    return ok(await this.edar.hold(u, pid, id, dto.reason, dto.clarification));
  }

  @Post('drawings/:drawingId/resume')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  async resume(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarNoteDto) {
    return ok(await this.edar.resume(u, pid, id, dto.note));
  }

  @Post('drawings/:drawingId/reopen')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  @ApiOperation({ summary: 'Withdraw a release and take the revision back into review (the release record is kept, invalidated)' })
  async reopen(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('drawingId') id: string, @Body() dto: EdarReasonDto) {
    return ok(await this.edar.reopen(u, pid, id, dto.reason));
  }

  @Post('actions/assign')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  async assign(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EdarAssignDto) {
    return ok(await this.edar.assign(u, pid, dto));
  }

  @Post('actions/:actionId/respond')
  async respond(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarRespondDto) {
    return ok(await this.edar.respond(u, pid, id, dto.responseText, Boolean(dto.submitForVerification)));
  }

  @Post('actions/:actionId/verify')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
  async verify(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('actionId') id: string, @Body() dto: EdarVerifyDto) {
    return ok(await this.edar.verify(u, pid, id, dto.decision, dto.note));
  }

  @Post('actions/:actionId/close-no-change')
  @RequireExactRoles(...EDAR_REVIEWER_COMPANY_ROLES)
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
