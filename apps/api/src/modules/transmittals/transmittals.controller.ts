import { Controller, Get, Post, Patch, Delete, Body, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { TransmittalsService } from './transmittals.service';
import { CreateTransmittalDto } from './dto/create-transmittal.dto';
import { UpdateTransmittalDto } from './dto/update-transmittal.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('transmittals')
@ApiBearerAuth()
@Controller('projects/:projectId/transmittals')
export class TransmittalsController {
  constructor(private readonly svc: TransmittalsService) {}

  // Previously ungated: same new restriction as submittals.controller.ts's
  // own create(), part of the same "Document Approvals" matrix row.
  @Post()
  @RequireCategoryAction('document_approvals', 'create')
  @ApiOperation({ summary: 'Create a new transmittal' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateTransmittalDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List transmittals with filtering and pagination' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { status?: string; purpose?: string },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get transmittal count summary' })
  async getSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getSummary(u.companyId, pid));
  }

  @Get(':id')
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Patch(':id')
  @RequireCategoryAction('document_approvals', 'edit', 'manage_project_records')
  async update(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateTransmittalDto) {
    return ok(await this.svc.update(u.companyId, pid, id, dto));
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
