import { Controller, Get, Post, Body, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { TimelineService } from './timeline.service';
import { CreateTimelineEntryDto } from './dto/create-entry.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../common/http/ok-response';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';

@ApiTags('timeline')
@ApiBearerAuth()
@Controller('projects/:projectId/timeline')
export class TimelineController {
  constructor(private readonly svc: TimelineService) {}

  // Same rule as registering a capture: anyone who may raise an issue (or holds the old grant).
  @Post()
  @RequireCategoryAction('issues_snags', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Add a timeline entry (links a phase, date, and optional capture to a location)' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateTimelineEntryDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'Get project timeline — all entries, filterable by phase, location, date range' })
  async getProjectTimeline(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query('phase') phase?: string,
    @Query('locationId') locationId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return ok(await this.svc.getProjectTimeline(u.companyId, pid, { phase, locationId, dateFrom, dateTo }));
  }

  @Get('phase-overview')
  @ApiOperation({ summary: 'Get phase progression overview for the dashboard' })
  async getPhaseOverview(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getPhaseOverview(u.companyId, pid));
  }

  @Get('location/:locationId')
  @ApiOperation({ summary: 'Get full capture history for one location across time — the core timeline viewer' })
  async getLocationHistory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('locationId') lid: string) {
    return ok(await this.svc.getLocationHistory(u.companyId, pid, lid));
  }

  @Get('compare')
  @ApiOperation({ summary: 'Side-by-side comparison of two captures at the same location' })
  async compare(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('a', ParseUUIDPipe) a: string, @Query('b', ParseUUIDPipe) b: string) {
    // Both captures must belong to this project, so access to one project never shows another's photos.
    return ok(await this.svc.getComparison(u.companyId, pid, a, b));
  }
}