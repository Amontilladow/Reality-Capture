import { Controller, Get, Post, Patch, Delete, Body, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { QaInspectionsService } from './qa-inspections.service';
import { CreateQaInspectionDto } from './dto/create-qa-inspection.dto';
import { UpdateQaInspectionDto } from './dto/update-qa-inspection.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('qa')
@ApiBearerAuth()
@Controller('projects/:projectId/qa-inspections')
export class QaInspectionsController {
  constructor(private readonly svc: QaInspectionsService) {}

  // Previously ungated: the owner's org-category matrix ("QAQC
  // Checklists/Inspections") scopes creation to QAQC Team (and Engineering
  // Manager, always); Construction Team only gets view/edit on items
  // already assigned to them, not creation. No fallbackPermissions; no
  // discretionary grant for "create a QA inspection" existed to preserve.
  @Post()
  @RequireCategoryAction('qaqc_checklists', 'create')
  @ApiOperation({ summary: 'Create a new QA/QC inspection' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateQaInspectionDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List QA/QC inspections with filtering and pagination' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { status?: string },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get QA/QC inspection count summary' })
  async getSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getSummary(u.companyId, pid));
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Patch(':id')
  @RequireCategoryAction('qaqc_checklists', 'edit', 'manage_project_records')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateQaInspectionDto) {
    return ok(await this.svc.update(u.companyId, pid, id, u.id, dto, u.companyRole));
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
}
