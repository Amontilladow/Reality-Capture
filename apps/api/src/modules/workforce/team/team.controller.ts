import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TeamService } from './team.service';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/team')
export class TeamController {
  constructor(private readonly svc: TeamService) {}

  @Get()
  @ApiOperation({ summary: 'List the people whose workforce data the super admin can view (everyone active in the company)' })
  async getMyTeam(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.getMyTeam(u.companyId, u.id, u.companyRole));
  }
}
