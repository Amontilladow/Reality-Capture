import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ActivitiesService } from './activities.service';
import { ProjectAccessService } from '../../../common/authorization/project-access.service';
import { IngestActivitiesDto } from './dto/ingest-activities.dto';
import { AttributeActivityDto } from './dto/attribute-activity.dto';
import { ActivitySummaryQueryDto } from './dto/activity-summary-query.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/activities')
export class ActivitiesController {
  constructor(private readonly svc: ActivitiesService, private readonly access: ProjectAccessService) {}

  @Post('ingest')
  @ApiOperation({ summary: 'Batch-ingest activity events from a device agent (idempotent per device+clientEventId)' })
  async ingest(@CurrentUser() u: AuthenticatedUser, @Body() dto: IngestActivitiesDto) {
    return ok(await this.svc.ingest(u.companyId, u.id, dto));
  }

  @Get('me')
  @ApiOperation({ summary: 'Get the current user\'s own activity summary' })
  async getMySummary(@CurrentUser() u: AuthenticatedUser, @Query() query: ActivitySummaryQueryDto) {
    return ok(await this.svc.getMySummary(u.companyId, u.id, query.from, query.to));
  }

  // Declared after 'me' so that literal route keeps matching
  // /workforce/activities/me; Nest/Express register routes in class
  // declaration order, and a ':userId' route declared first would swallow
  // 'me' as if it were a userId.
  @Get(':userId')
  @ApiOperation({ summary: 'Get another user\'s activity summary (manager/leadership visibility only)' })
  async getSummaryForUser(@CurrentUser() u: AuthenticatedUser, @Param('userId') userId: string, @Query() query: ActivitySummaryQueryDto) {
    return ok(await this.svc.getMySummary(u.companyId, u.id, query.from, query.to, userId, u.companyRole));
  }

  @Post(':activityId/attribute')
  @ApiOperation({ summary: 'Manually attribute one of the current user\'s own activities to a project' })
  async attribute(@CurrentUser() u: AuthenticatedUser, @Param('activityId') activityId: string, @Body() dto: AttributeActivityDto) {
    await this.access.assertProjectAccess(u, dto.projectId, 'POST /workforce/activities/:activityId/attribute');
    return ok(await this.svc.attribute(u.companyId, u.id, activityId, dto.projectId));
  }
}
