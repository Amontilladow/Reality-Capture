import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { ok } from '../../common/http/ok-response';
import { ProjectContractorsService } from './project-contractors.service';
import { CreateProjectContractorDto, RenameProjectContractorDto } from './dto/project-contractor.dto';

// The Projects Documents Hub contractor registry. Permissions reuse the Drawings category the hub already runs on
// (no new permission is created or granted): reading is open to the project like the register itself; registering
// a contractor needs the same right as registering a document ('create'); renaming, deactivating and deleting need
// 'edit'. 'manage_project_records' passes both, exactly as on the register.
@ApiTags('project-contractors')
@ApiBearerAuth()
@Controller('projects/:projectId/contractors')
export class ProjectContractorsController {
  constructor(private readonly svc: ProjectContractorsService) {}

  @Get()
  @ApiOperation({ summary: "This project's contractor registry (main contractor and subcontractors)" })
  async list(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string,
    @Query('partyType') partyType?: string, @Query('includeInactive') includeInactive?: string,
  ) {
    return ok(await this.svc.list(u.companyId, pid, { partyType, includeInactive: includeInactive === 'true' }));
  }

  @Post()
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register a contractor on this project' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string, @Body() dto: CreateProjectContractorDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto.partyType, dto.name));
  }

  @Patch(':contractorId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Rename a contractor (keeps its id, documents, share links and QR codes)' })
  async rename(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string,
    @Param('contractorId', ParseUUIDPipe) id: string, @Body() dto: RenameProjectContractorDto,
  ) {
    return ok(await this.svc.rename(u.companyId, pid, id, dto.name));
  }

  @Post(':contractorId/deactivate')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Deactivate a contractor: hidden from new uploads, kept on its documents' })
  async deactivate(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string, @Param('contractorId', ParseUUIDPipe) id: string) {
    return ok(await this.svc.setActive(u.companyId, pid, id, u.id, false));
  }

  @Post(':contractorId/reactivate')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Reactivate a contractor' })
  async reactivate(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string, @Param('contractorId', ParseUUIDPipe) id: string) {
    return ok(await this.svc.setActive(u.companyId, pid, id, u.id, true));
  }

  @Delete(':contractorId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Delete a contractor that no document uses (otherwise deactivate it)' })
  async remove(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) pid: string, @Param('contractorId', ParseUUIDPipe) id: string) {
    await this.svc.remove(u.companyId, pid, id);
    return ok({ deleted: true });
  }
}
