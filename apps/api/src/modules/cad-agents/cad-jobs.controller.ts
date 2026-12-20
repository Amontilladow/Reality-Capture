import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { EngineeringTool, PlatformOwnerGuard } from '../../common/platform-owner/platform-owner.guard';
import { CadJobsService } from './cad-jobs.service';
import { CreateCadJobsDto } from './dto/cad-agent.dto';

// The engineer's side of the CAD step, inside the GIS preparation page: the DWG and official QC results
// for one GIS run. Same permissions as the GIS preparation module it extends.
@ApiTags('gis-prep')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@EngineeringTool()
@Controller('projects/:projectId/gis-prep/jobs/:gisJobId/cad-jobs')
export class CadJobsController {
  constructor(private readonly jobs: CadJobsService) {}

  @Get()
  @ApiOperation({ summary: 'DWG conversion and official ADM QC runs for one GIS preparation job' })
  async list(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('gisJobId', ParseUUIDPipe) gisJobId: string) {
    return { data: await this.jobs.listForGisJob(u.companyId, pid, gisJobId), error: null };
  }

  @Get(':cadJobId')
  @ApiOperation({ summary: 'One CAD job with downloads and processing history' })
  async get(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('cadJobId', ParseUUIDPipe) cadJobId: string) {
    return { data: await this.jobs.getJob(u.companyId, pid, cadJobId), error: null };
  }

  @Post()
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Send the prepared drawings of a GIS run to a CAD workstation (DWG + official QC)' })
  async create(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('gisJobId', ParseUUIDPipe) gisJobId: string,
    @Body() dto: CreateCadJobsDto,
  ) {
    if (process.env.CAD_AGENT_ENABLED !== 'true') {
      throw new BadRequestException('The CAD workstation step is switched off on this server (CAD_AGENT_ENABLED is not true).');
    }
    return { data: await this.jobs.createForGisJob(u.companyId, pid, gisJobId, u.id, dto.outputPaths), error: null };
  }
}
