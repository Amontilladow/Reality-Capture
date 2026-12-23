import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EngineeringTool, PlatformOwnerGuard } from '../../common/platform-owner/platform-owner.guard';
import { CadAdminAccessGuard } from './cad-admin-access.guard';
import { CadAgentsService } from './cad-agents.service';
import { CadJobsService } from './cad-jobs.service';
import { CreateEnrollmentCodeDto, RevokeCadAgentDto, UpdateCadAgentDto } from './dto/cad-agent.dto';
import { ok } from '../../common/http/ok-response';

// CAD workstation administration: enrollment codes, the agent list, revocation, policy, the job queue.
// Same Toolbox gate as GIS preparation (PlatformOwnerGuard), then CadAdminAccessGuard: company administrators and
// the technical and BIM team (Technical Manager, Technical Coordinator, BIM Coordinator, BIM Lead, BIM Manager).
@ApiTags('cad-agents')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard, CadAdminAccessGuard)
@EngineeringTool()
@Controller('cad-agents')
export class CadAdminController {
  constructor(private readonly agents: CadAgentsService, private readonly jobs: CadJobsService) {}

  @Post('enrollment-codes')
  @ApiOperation({ summary: 'Create a single-use enrollment code for one CAD workstation (valid 24 hours)' })
  async createCode(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateEnrollmentCodeDto) {
    return ok(await this.agents.createEnrollmentCode(u.companyId, u.id, dto.label));
  }

  @Get()
  @ApiOperation({ summary: 'List enrolled CAD workstations with status, versions and last heartbeat' })
  async list(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.agents.list(u.companyId));
  }

  @Patch(':agentId')
  @ApiOperation({ summary: 'Enable/disable a CAD workstation or change its scheduling policy' })
  async update(@CurrentUser() u: AuthenticatedUser, @Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: UpdateCadAgentDto) {
    return ok(await this.agents.update(u.companyId, agentId, u.id, dto));
  }

  @Post(':agentId/revoke')
  @ApiOperation({ summary: 'Revoke a CAD workstation; its running job returns to the queue' })
  async revoke(@CurrentUser() u: AuthenticatedUser, @Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: RevokeCadAgentDto) {
    return ok(await this.agents.revoke(u.companyId, agentId, u.id, dto.reason));
  }

  @Get('jobs')
  @ApiOperation({ summary: 'CAD job queue (queue | failed | recent)' })
  async jobsList(@CurrentUser() u: AuthenticatedUser, @Query('view') view?: string) {
    const v = view === 'failed' || view === 'recent' ? view : 'queue';
    return ok(await this.jobs.adminList(u.companyId, v));
  }

  @Post('jobs/:jobId/retry')
  @ApiOperation({ summary: 'Put a failed or cancelled CAD job back in the queue' })
  async retry(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return ok(await this.jobs.retry(u.companyId, jobId, u.id));
  }

  @Post('jobs/:jobId/cancel')
  @ApiOperation({ summary: 'Cancel a waiting or running CAD job' })
  async cancel(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return ok(await this.jobs.cancel(u.companyId, jobId, u.id));
  }
}
