import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { hasFullAccessByRole, type AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../decorators/current-user.decorator';
import { PlatformOwnerService } from './platform-owner.service';
import { ok } from '../http/ok-response';

@ApiTags('platform-owner')
@ApiBearerAuth()
@Controller('platform-owner')
export class PlatformOwnerController {
  constructor(private readonly owner: PlatformOwnerService) {}

  // Only drives which navigation items the web app draws. It grants nothing: every owner-only route re-checks
  // the caller server-side. Returns the same shape for everyone, so it reveals nothing about other accounts.
  @Get('me')
  @ApiOperation({ summary: 'Is the caller the Platform Owner? (navigation hint only)' })
  async me(@CurrentUser() u: AuthenticatedUser) {
    const isOwner = await this.owner.isPlatformOwner(u);
    return ok({ isOwner, engineeringToolsPublic: this.owner.engineeringToolsPublic, realityCapture: isOwner || this.owner.realityCapturePublic || hasFullAccessByRole(u.companyRole) });
  }
}
