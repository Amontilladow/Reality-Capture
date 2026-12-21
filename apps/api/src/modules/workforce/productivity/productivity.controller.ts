import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ProductivityService } from './productivity.service';
import { ProductivityQueryDto } from './dto/productivity-query.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/productivity')
export class ProductivityController {
  constructor(private readonly svc: ProductivityService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the current user\'s own explainable productivity score for a period (always includes factors)' })
  async getMyScore(@CurrentUser() u: AuthenticatedUser, @Query() query: ProductivityQueryDto) {
    // An explicit from/to range (e.g. matching the activity summary's own
    // window) takes precedence over the day/week calendar shortcut below.
    if (query.from && query.to) {
      return ok(await this.svc.getMyScoreForRange(u.companyId, u.id, query.from, query.to));
    }
    const periodType = query.periodType ?? 'week';
    const periodStart = query.periodStart ?? new Date().toISOString();
    return ok(await this.svc.getMyScore(u.companyId, u.id, periodType, periodStart));
  }

  // Declared after 'me' so that literal route keeps matching
  // /workforce/productivity/me; see the identical note on
  // ActivitiesController.getSummaryForUser.
  @Get(':userId')
  @ApiOperation({ summary: 'Get another user\'s explainable productivity score (manager/leadership visibility only)' })
  async getScoreForUser(@CurrentUser() u: AuthenticatedUser, @Param('userId') userId: string, @Query() query: ProductivityQueryDto) {
    if (query.from && query.to) {
      return ok(await this.svc.getMyScoreForRange(u.companyId, u.id, query.from, query.to, userId, u.companyRole));
    }
    const periodType = query.periodType ?? 'week';
    const periodStart = query.periodStart ?? new Date().toISOString();
    return ok(await this.svc.getMyScore(u.companyId, u.id, periodType, periodStart, userId, u.companyRole));
  }
}
