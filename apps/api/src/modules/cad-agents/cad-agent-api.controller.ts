import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { CadAgentAuthGuard, CurrentCadAgent, type CadAgentContext } from './cad-agent-auth.guard';
import { CadAgentsService } from './cad-agents.service';
import { CadJobsService } from './cad-jobs.service';
import {
  CadClaimDto, CadCompleteDto, CadFailDto, CadHeartbeatDto, CadProgressDto, CadUploadUrlsDto, EnrollCadAgentDto,
} from './dto/cad-agent.dto';
import { ok } from '../../common/http/ok-response';

// The machine-to-machine API the Windows CAD agent calls. Every call is outbound from the workstation
// (HTTPS pull); M4OS never connects to a workstation. @Public() turns the JWT/tenancy/role guards off for this
// controller; the device token guard (CadAgentAuthGuard) is the authentication instead, except for enroll,
// which is authenticated by its single-use code and rate-limited.
@ApiExcludeController()
@Public()
@Controller('cad-agent/v1')
export class CadAgentApiController {
  constructor(private readonly agents: CadAgentsService, private readonly jobs: CadJobsService) {}

  @Post('enroll')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async enroll(@Body() dto: EnrollCadAgentDto) {
    return ok(await this.agents.enroll(dto));
  }

  @Post('heartbeat')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async heartbeat(@CurrentCadAgent() agent: CadAgentContext, @Body() dto: CadHeartbeatDto) {
    return ok(await this.agents.heartbeat(agent.companyId, agent.agentId, dto));
  }

  @Post('jobs/claim')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async claim(@CurrentCadAgent() agent: CadAgentContext, @Body() dto: CadClaimDto) {
    return ok({ job: await this.jobs.claim(agent, dto.idle) });
  }

  @Post('jobs/:jobId/progress')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async progress(@CurrentCadAgent() agent: CadAgentContext, @Param('jobId', ParseUUIDPipe) jobId: string, @Body() dto: CadProgressDto) {
    return ok(await this.jobs.progress(agent, jobId, dto));
  }

  @Post('jobs/:jobId/upload-urls')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async uploadUrls(@CurrentCadAgent() agent: CadAgentContext, @Param('jobId', ParseUUIDPipe) jobId: string, @Body() dto: CadUploadUrlsDto) {
    return ok(await this.jobs.uploadUrls(agent, jobId, dto.leaseToken, dto.files));
  }

  @Post('jobs/:jobId/complete')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async complete(@CurrentCadAgent() agent: CadAgentContext, @Param('jobId', ParseUUIDPipe) jobId: string, @Body() dto: CadCompleteDto) {
    const job = await this.jobs.complete(agent, jobId, dto);
    return ok({ status: job.status, qcErrorCount: job.qcErrorCount ?? null, qcReportParsed: job.qcReportParsed ?? false });
  }

  @Post('jobs/:jobId/fail')
  @HttpCode(200)
  @UseGuards(CadAgentAuthGuard)
  async fail(@CurrentCadAgent() agent: CadAgentContext, @Param('jobId', ParseUUIDPipe) jobId: string, @Body() dto: CadFailDto) {
    return ok(await this.jobs.fail(agent, jobId, dto));
  }
}
