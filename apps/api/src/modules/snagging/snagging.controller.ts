import { Controller, Get, Post, Patch, Delete, Body, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { SnaggingService } from './snagging.service';
import { CreateSnagItemDto } from './dto/create-snag-item.dto';
import { UpdateSnagItemDto } from './dto/update-snag-item.dto';
import { AddSnagActivityDto } from './dto/add-snag-activity.dto';
import { ForwardSnagDto } from './dto/forward-snag.dto';
import { ForceSnagStatusDto } from './dto/force-snag-status.dto';
import { SnagAttachmentUploadUrlDto } from './dto/snag-attachment-upload-url.dto';
import { AddSnagAttachmentDto } from './dto/add-snag-attachment.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('snagging')
@ApiBearerAuth()
@Controller('projects/:projectId/snag-items')
export class SnaggingController {
  constructor(private readonly svc: SnaggingService) {}

  // Previously ungated: the owner's org-category matrix ("Issues/Snags")
  // scopes creation to Construction Team/QAQC Team (and Engineering
  // Manager, always); Management/Engineering Team/Document Control are now
  // restricted here, same new restriction as issues.controller.ts's
  // own create(). No fallbackPermissions; no discretionary grant for
  // "create a snag item" existed to preserve.
  @Post()
  @RequireCategoryAction('issues_snags', 'create')
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateSnagItemDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List snag items with filtering and pagination' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { status?: string; priority?: string },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Get('summary')
  async getSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getSummary(u.companyId, pid));
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Patch(':id')
  @RequireCategoryAction('issues_snags', 'edit', 'manage_project_records')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateSnagItemDto) {
    return ok(await this.svc.update(u.companyId, pid, id, u.id, dto));
  }

  @Delete(':id')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  async delete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.delete(u.companyId, pid, id));
  }

  @Post('bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  async bulkDelete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return ok(await this.svc.bulkDelete(u.companyId, pid, dto.ids));
  }

  @Get(':id/activities')
  async getActivities(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getActivities(u.companyId, pid, id));
  }

  @Post(':id/activities')
  @ApiOperation({ summary: 'Add a comment or activity to a snag item' })
  async addActivity(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: AddSnagActivityDto) {
    return ok(await this.svc.addActivity(u.companyId, pid, id, u.id, dto));
  }

  @Post(':id/forward')
  @ApiOperation({ summary: 'Forward (reassign) a snag item to another user' })
  async forward(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: ForwardSnagDto,
  ) {
    return ok(await this.svc.forward(u.companyId, pid, id, u.id, dto));
  }

  // Either manage_project_records (everyone who could already
  // verify) OR the narrower verify_snag_items permission; see
  // SnaggingService.verify()'s own comment for the segregation-of-duties
  // rationale.
  @Post(':id/verify')
  @RequireCategoryAction('issues_snags', 'approve', 'manage_project_records', 'verify_snag_items')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify a 'fixed' snag item" })
  async verify(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.verify(u.companyId, pid, id, u.id));
  }

  @Patch(':id/force-status')
  @Roles('company_admin', 'engineering_manager')
  @ApiOperation({ summary: 'Force a snag item to any status, bypassing normal transition rules' })
  async forceStatus(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: ForceSnagStatusDto,
  ) {
    return ok(await this.svc.forceStatus(u.companyId, pid, id, u.id, dto));
  }

  @Post(':id/attachments/upload-url')
  @ApiOperation({ summary: 'Get a presigned URL for uploading a file attachment to a snag item activity' })
  async getAttachmentUploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: SnagAttachmentUploadUrlDto,
  ) {
    return ok(await this.svc.getAttachmentUploadUrl(u.companyId, pid, dto));
  }

  @Post(':id/attachments')
  @ApiOperation({ summary: 'Register an uploaded file as a snag item activity attachment' })
  async addAttachment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: AddSnagAttachmentDto,
  ) {
    return ok(await this.svc.addAttachment(u.companyId, pid, id, u.id, dto));
  }
}
