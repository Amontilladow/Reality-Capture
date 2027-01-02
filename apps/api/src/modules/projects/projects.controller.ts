import {
  Controller, Get, Post, Put, Patch, Delete, Body, Param, ParseEnumPipe, HttpCode, HttpStatus,
} from '@nestjs/common';
import { RequestToJoinDto, JoinRequestDecisionDto } from './dto/join-request.dto';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { BrandingUploadUrlDto } from './dto/branding-upload-url.dto';
import { CoverUploadUrlDto, SetCoverDto } from './dto/cover-upload.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { BulkAddMembersDto, BulkSetOrganizationDto } from './dto/bulk-team.dto';
import { CreatePermissionGrantDto } from './dto/create-permission-grant.dto';
import { ModuleAccessDto } from './dto/module-access.dto';
import { UpsertOrganizationDto } from './dto/upsert-organization.dto';
import { AddOrganizationMemberDto } from './dto/add-organization-member.dto';
import { InviteToProjectDto } from './dto/invite-to-project.dto';
import { UsersService } from '../users/users.service';
import { OrganizationLogoUploadUrlDto } from './dto/organization-logo-upload-url.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireExactRoles } from '../../common/decorators/require-exact-roles.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { PROJECT_PERMISSIONS, type AuthenticatedUser, type PaginationQuery, type ProjectPermission } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';
import { isOutsideParty } from '@engineeringos/types';

/** The totals cover modules an outside party may not have been given. */
const withoutCounts = <T extends object>(project: T) => ({ ...project, openIssueCount: 0, captureCount: 0, memberCount: 0 });

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService, private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List all projects for the company' })
  async findAll(@CurrentUser() u: AuthenticatedUser, @ListQuery() query: PaginationQuery) {
    const result = await this.projects.findAll(u.companyId, query, { userId: u.id, companyRole: u.companyRole });
    return paginatedResponse(isOutsideParty(u.companyRole) ? { ...result, data: result.data.map(withoutCounts) } : result);
  }

  @Post()
  @Roles('super_admin') // creating a project is a super-admin decision
  @ApiOperation({ summary: 'Create a new project' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateProjectDto) {
    return ok(await this.projects.create(u.companyId, u.id, dto));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get project details' })
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    const project = await this.projects.findOne(u.companyId, id);
    return ok(isOutsideParty(u.companyRole) ? withoutCounts(project) : project);
  }

  // This route previously had no @Roles/
  // @RequireProjectPermission at all; ProjectsService.update() only
  // scoped by company_id, so any authenticated company user (down to the
  // lowest-weight role) could rename/re-phase/rewrite any project in the
  // company. Confirmed live during the Phase 6 audit. Gated on
  // 'manage_project_records' to match every other structural-data edit
  // (Documents/Drawings/Captures/BIM models all require this same
  // permission to create/update): super_admin and this project's
  // project_lead still pass via ProjectAuthorizationService's bypasses.
  @Patch(':id')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Update project details' })
  async update(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return ok(await this.projects.update(u.companyId, id, dto));
  }

  // Same gap and same fix as update() above; issuing a presigned upload
  // URL for the project's logo/stamp is itself a low-severity action, but
  // nothing should write project branding without at least the same
  // permission required to edit the project's other fields.
  @Post(':id/branding/upload-url')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: "Get a presigned URL for uploading this project's logo or stamp" })
  async getBrandingUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: BrandingUploadUrlDto) {
    return ok(await this.projects.getBrandingUploadUrl(u.companyId, id, dto.filename, dto.sizeBytes, dto.kind));
  }

  // The project's photo on the Projects page card. Only a super admin may set it (Moe, 24 Dec 2026), enforced here
  // on the server, not only by hiding the button.
  @Post(':id/cover/upload-url')
  @RequireExactRoles('super_admin')
  @ApiOperation({ summary: "Get a presigned URL for uploading this project's cover photo (super admin only)" })
  async getCoverUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: CoverUploadUrlDto) {
    return ok(await this.projects.getCoverUploadUrl(u.companyId, id, dto.filename, dto.sizeBytes));
  }

  @Put(':id/cover')
  @RequireExactRoles('super_admin')
  @ApiOperation({ summary: "Set or remove this project's cover photo (super admin only)" })
  async setCover(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetCoverDto) {
    return ok(await this.projects.setCover(u.companyId, id, dto.storageKey ?? null));
  }

  // ── Project organizations ─────────────────────────────────────
  // Writes are gated on 'manage_team'; there's no dedicated "manage
  // project settings" permission; this is the closest existing semantic
  // fit for project-level administrative configuration, and matches
  // ManageMembersModal already being where manage_team grant-holders
  // configure the team. The read below is deliberately NOT gated; same
  // convention as RFI attachments' GET :id/attachments: displaying
  // already-configured branding is not a sensitive action, and every
  // project member viewing an RFI needs to see its organization header,
  // not just manage_team holders. Gating the read would silently blank
  // out the whole header for everyone else, defeating the feature.
  @Get(':id/organizations')
  @ApiOperation({ summary: "List this project's configured stakeholder organizations" })
  async getOrganizations(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getOrganizations(u.companyId, id));
  }

  @Put(':id/organizations/:slot')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: "Configure one of this project's 5 stakeholder organization slots" })
  async upsertOrganization(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Body() dto: UpsertOrganizationDto,
  ) {
    return ok(await this.projects.upsertOrganization(u.companyId, id, slot, dto));
  }

  @Put(':id/organizations/:slot/access')
  @RequireExactRoles('super_admin')
  @ApiOperation({ summary: "Choose which modules this outside company reads or writes on the project" })
  async setModuleAccess(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Param('slot') slot: string, @Body() dto: ModuleAccessDto) {
    return ok(await this.projects.setModuleAccess(u.companyId, id, slot, dto.modules));
  }

  @Post(':id/organizations/:slot/logo-upload-url')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: "Get a presigned URL for uploading an organization slot's logo" })
  async getOrganizationLogoUploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Body() dto: OrganizationLogoUploadUrlDto,
  ) {
    return ok(await this.projects.getOrganizationLogoUploadUrl(u.companyId, id, slot, dto.filename, dto.sizeBytes));
  }

  // ── Project organization membership ──────────────────────
  // Which stakeholder party (client/pmc/ldc/main_contractor/subcontractor)
  // an existing project member personally belongs to; gated the same as
  // every other project-organization write above ('manage_team'). The read
  // is deliberately NOT gated, same rationale as getOrganizations() above:
  // every project member needs to see who's on which stakeholder party,
  // not just manage_team holders.
  @Get(':id/organizations/members')
  @ApiOperation({ summary: "List every project member's organization slot assignment" })
  async getOrganizationMembers(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getOrganizationMembers(u.companyId, id));
  }

  @Post(':id/organizations/:slot/members')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Assign an existing project member to this organization slot' })
  async addOrganizationMember(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Body() dto: AddOrganizationMemberDto,
  ) {
    return ok(await this.projects.addOrganizationMember(u.companyId, id, slot, dto.userId, u.id));
  }

  @Delete(':id/organizations/members/:userId')
  @RequireProjectPermission('manage_team')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Remove a project member's organization slot assignment" })
  async removeOrganizationMember(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Param('userId') userId: string) {
    return ok(await this.projects.removeOrganizationMember(u.companyId, id, userId));
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'Get project members' })
  async getMembers(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getMembers(u.companyId, id));
  }

  @Get(':id/assignable-members')
  @ApiOperation({ summary: 'People who can be assigned work on this project: members, all-projects roles and explicit grants (active only)' })
  async getAssignableMembers(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getAssignableMembers(u.companyId, id, { userId: u.id, companyRole: u.companyRole }));
  }

  @Post(':id/members/bulk')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Add several company members to the project at once, with their organization' })
  async bulkAddMembers(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: BulkAddMembersDto) {
    return ok(await this.projects.bulkAddMembers(u.companyId, id, u.id, dto));
  }

  @Post(':id/organizations/members/bulk')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Set (or clear) the organization of several project members at once' })
  async bulkSetOrganization(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: BulkSetOrganizationDto) {
    return ok(await this.projects.bulkSetOrganization(u.companyId, id, u.id, dto.userIds, dto.slot));
  }

  // Any signed-in, approved member of the company that owns the project. Never creates an account.
  @Post('join')
  @ApiOperation({ summary: 'Ask to join a project through its link (approved company members only)' })
  async requestToJoin(@CurrentUser() u: AuthenticatedUser, @Body() dto: RequestToJoinDto) {
    return ok(await this.projects.requestToJoin({ id: u.id, companyId: u.companyId }, dto.code));
  }

  @Get(':id/join-requests')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Pending requests to join this project through its link' })
  async listJoinRequests(@Param('id') id: string, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.projects.listJoinRequests(u.companyId, id));
  }

  @Post(':id/join-requests/:requestId/decision')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Approve (with a project role) or reject a request to join' })
  async decideJoinRequest(@Param('id') id: string, @Param('requestId') requestId: string, @CurrentUser() u: AuthenticatedUser, @Body() dto: JoinRequestDecisionDto) {
    return ok(await this.projects.decideJoinRequest(u.companyId, id, requestId, u.id, dto));
  }

  @Get(':id/join-link')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: "This project's own join code (not the company-wide sign-up code)" })
  async getJoinLink(@Param('id') id: string, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.projects.getJoinCode(u.companyId, id));
  }

  @Post(':id/join-link/regenerate')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: "Create or replace this project's join code; the previous one stops working, other projects are unaffected" })
  async regenerateJoinLink(@Param('id') id: string, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.projects.regenerateJoinCode(u.companyId, id));
  }

  @Post(':id/members')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Add a member to the project' })
  async addMember(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: AddMemberDto) {
    return ok(await this.projects.addMember(u.companyId, id, u.id, dto));
  }

  // Invite a person and record, in the same action, which party they represent on this project. Gated like
  // POST /users/invite (company_admin, engineering_manager, project_manager, with the same cap on the inviter's own
  // authority inside UsersService.invite()) AND by this project's 'manage_team'. The invitee joins the project as a
  // plain 'viewer' and cannot use it until an admin approves their company role (pending-approval gate); the
  // organization slot is only the project designation and never maps to a company role.
  @Post(':id/invitations')
  @Roles('company_admin', 'engineering_manager', 'project_manager')
  @RequireProjectPermission('manage_team')
  @ApiOperation({ summary: 'Invite a person to the company and this project, recording their organization on the project' })
  async inviteToProject(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: InviteToProjectDto) {
    await this.projects.findOne(u.companyId, id);
    const invited = await this.users.invite(u.companyId, u.id, u.companyRole, { email: dto.email, ...(dto.companyRole ? { companyRole: dto.companyRole } : {}) });
    const userId = ('id' in invited && invited.id ? invited.id : await this.projects.findUserIdByEmail(u.companyId, dto.email)) as string | null;
    if (userId) {
      await this.projects.addMember(u.companyId, id, u.id, { userId, role: 'viewer' });
      if (dto.organizationSlot) await this.projects.addOrganizationMember(u.companyId, id, dto.organizationSlot, userId, u.id);
    }
    return ok({ ...invited, userId, projectId: id, organizationSlot: dto.organizationSlot ?? null });
  }

  @Delete(':id/members/:userId')
  @Roles('super_admin') // removing someone from a project is a super-admin decision (manage_team alone is not enough)
  @RequireProjectPermission('manage_team')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a member from the project' })
  async removeMember(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Param('userId') userId: string) {
    return ok(await this.projects.removeMember(u.companyId, id, userId));
  }

  @Get(':id/permission-grants')
  @Roles('super_admin')
  @ApiOperation({ summary: "List a project's per-project permission grants" })
  async getPermissionGrants(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getPermissionGrants(u.companyId, id));
  }

  @Post(':id/permission-grants')
  @Roles('super_admin')
  @ApiOperation({ summary: 'Grant a company_admin a specific permission on this project' })
  async grantPermission(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: CreatePermissionGrantDto) {
    return ok(await this.projects.grantPermission(u.companyId, id, u.id, dto));
  }

  @Delete(':id/permission-grants/:userId/:permission')
  @Roles('super_admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a permission grant' })
  async revokePermission(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Param('permission', new ParseEnumPipe(PROJECT_PERMISSIONS)) permission: ProjectPermission,
  ) {
    return ok(await this.projects.revokePermission(u.companyId, id, userId, permission));
  }

  @Get(':id/hierarchy')
  @ApiOperation({ summary: 'Get full building/level hierarchy for a project' })
  async getHierarchy(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.projects.getHierarchy(u.companyId, id));
  }
}