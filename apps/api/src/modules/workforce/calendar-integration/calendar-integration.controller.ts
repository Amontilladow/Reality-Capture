import { Controller, Delete, Get, HttpStatus, Query, Redirect, Logger } from '@nestjs/common';
import { errorMessage } from '../../../common/exceptions/error-message';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CalendarIntegrationService } from './calendar-integration.service';
import { OAuthCallbackQueryDto } from './dto/oauth-callback-query.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@Controller('workforce/calendar-integration/google-calendar')
export class CalendarIntegrationController {
  private readonly logger = new Logger(CalendarIntegrationController.name);

  constructor(
    private readonly svc: CalendarIntegrationService,
    private readonly config: ConfigService,
  ) {}

  @WorkforceSuperAdminOnly()
  @Get('authorize-url')
  @ApiOperation({ summary: 'Get the Google OAuth consent URL to connect the current user\'s calendar' })
  async getAuthorizeUrl(@CurrentUser() u: AuthenticatedUser) {
    return ok({ url: this.svc.getAuthorizeUrl(u.companyId, u.id) });
  }

  // Google redirects the browser here directly: there is no JWT bearer
  // token on this request, no request.user, no tenant context. @Public()
  // bypasses JwtAuthGuard/SubscriptionGuard/etc. (see their own isPublic
  // checks) so this route is reachable at all; the actual authorization is
  // the signed `state` parameter itself (see oauth-state.util.ts).
  @Public()
  @Get('callback')
  @Redirect()
  @ApiOperation({ summary: 'Google OAuth callback -- not called directly by API clients' })
  async callback(@Query() query: OAuthCallbackQueryDto) {
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    // The same Google client serves the personal calendar too; its signed
    // state says which page started the flow.
    const returnTo = this.svc.returnToFromState(query.state);
    const redirectTo = (outcome: 'connected' | 'declined' | 'failed') => ({
      url: returnTo === 'calendar'
        ? `${frontendUrl}/projects/my-calendar?calendar=${outcome}&provider=google_calendar`
        // The Workforce page is the application route /projects/workforce. (This used to be
        // /workforce, which is not an application route, so the outcome was lost.)
        : `${frontendUrl}/projects/workforce?calendar=${outcome}`,
      statusCode: HttpStatus.FOUND,
    });

    if (query.error || !query.code || !query.state) {
      return redirectTo(query.error === 'access_denied' ? 'declined' : 'failed');
    }

    try {
      await this.svc.handleCallback(query.code, query.state);
      return redirectTo('connected');
    } catch (e) {
      // The user only sees 'failed'; keep the real cause for support.
      this.logger.warn(`Calendar connection callback failed: ${errorMessage(e)}`);
      return redirectTo('failed');
    }
  }

  @WorkforceSuperAdminOnly()
  @Get('status')
  @ApiOperation({ summary: 'Whether the current user has connected Google Calendar' })
  async getStatus(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.getStatus(u.companyId, u.id));
  }

  @WorkforceSuperAdminOnly()
  @Delete()
  @ApiOperation({ summary: 'Disconnect the current user\'s Google Calendar' })
  async disconnect(@CurrentUser() u: AuthenticatedUser) {
    await this.svc.disconnect(u.companyId, u.id);
    return ok({ disconnected: true });
  }

  @WorkforceSuperAdminOnly()
  @Get('events/today')
  @ApiOperation({ summary: 'The current user\'s calendar events for today in their time zone (live read, not persisted into activities)' })
  async getTodayEvents(@CurrentUser() u: AuthenticatedUser, @Query('timeZone') timeZone?: string) {
    return ok(await this.svc.getTodayEvents(u.companyId, u.id, timeZone));
  }
}
