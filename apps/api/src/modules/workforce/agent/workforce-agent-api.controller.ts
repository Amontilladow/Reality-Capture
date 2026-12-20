import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../common/decorators/public.decorator';
import { ActivitiesService } from '../activities/activities.service';
import { ScreenshotsService } from '../screenshots/screenshots.service';
import { CurrentWorkforceAgent, WorkforceAgentAuthGuard, type WorkforceAgentContext } from './workforce-agent-auth.guard';
import { WorkforceAgentService } from './workforce-agent.service';
import {
  EnrollWorkforceAgentDto, WorkforceAgentActivitiesDto, WorkforceAgentHeartbeatDto, WorkforceAgentRecordScreenshotDto,
} from './dto/agent.dto';

// The machine-to-machine API the Windows Workforce Agent calls (docs/workforce-agent-api.md). @Public() turns
// the JWT/tenancy/role guards off; the device token guard is the authentication instead, except for enroll,
// which is authenticated by its single-use code and rate-limited. Every route here only WRITES the enrolled
// employee's own data; nothing here returns activity or screenshots, so a device token can never read
// workforce data. Reading is super-admin-only (see the workforce controllers).
@ApiExcludeController()
@Public()
@Controller('workforce-agent/v1')
export class WorkforceAgentApiController {
  constructor(
    private readonly agents: WorkforceAgentService,
    private readonly activities: ActivitiesService,
    private readonly screenshots: ScreenshotsService,
  ) {}

  @Post('enroll')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async enroll(@Body() dto: EnrollWorkforceAgentDto) {
    return { data: await this.agents.enroll(dto), error: null };
  }

  @Post('heartbeat')
  @HttpCode(200)
  @UseGuards(WorkforceAgentAuthGuard)
  async heartbeat(@CurrentWorkforceAgent() a: WorkforceAgentContext, @Body() dto: WorkforceAgentHeartbeatDto) {
    return { data: await this.agents.heartbeat(a.companyId, a.deviceId, dto), error: null };
  }

  @Post('activities')
  @HttpCode(200)
  @UseGuards(WorkforceAgentAuthGuard)
  async activitiesIngest(@CurrentWorkforceAgent() a: WorkforceAgentContext, @Body() dto: WorkforceAgentActivitiesDto) {
    // deviceId comes from the token, never the body.
    const result = await this.activities.ingest(a.companyId, a.userId, {
      activities: dto.activities.map(item => ({ ...item, deviceId: a.deviceId })),
    });
    await this.agents.touch(a.companyId, a.deviceId);
    return { data: result, error: null };
  }

  @Post('screenshots/upload-url')
  @HttpCode(200)
  @UseGuards(WorkforceAgentAuthGuard)
  async screenshotUploadUrl(@CurrentWorkforceAgent() a: WorkforceAgentContext) {
    return { data: await this.screenshots.getUploadUrl(a.companyId, a.userId), error: null };
  }

  @Post('screenshots')
  @HttpCode(200)
  @UseGuards(WorkforceAgentAuthGuard)
  async screenshotRecord(@CurrentWorkforceAgent() a: WorkforceAgentContext, @Body() dto: WorkforceAgentRecordScreenshotDto) {
    const row = await this.screenshots.record(a.companyId, a.userId, { ...dto, deviceId: a.deviceId });
    return { data: { id: row.id, capturedAt: row.capturedAt }, error: null };
  }
}
