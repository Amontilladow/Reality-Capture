import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrivacyService } from './privacy.service';
import { UpdatePrivacySettingsDto } from './dto/update-privacy-settings.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/privacy-settings')
export class PrivacyController {
  constructor(private readonly svc: PrivacyService) {}

  @Get()
  @ApiOperation({ summary: 'Get the company\'s workforce monitoring privacy policy' })
  async get(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.get(u.companyId));
  }

  @Patch()
  @Roles('company_admin')
  @ApiOperation({ summary: 'Update the company\'s workforce monitoring privacy policy' })
  async update(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpdatePrivacySettingsDto) {
    return ok(await this.svc.update(u.companyId, u.id, dto));
  }
}
