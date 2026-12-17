import { Controller, Get, Post, Delete, Body, Param, Query, BadRequestException, HttpStatus, Redirect } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { ConnectCaldavDto } from './dto/connect-caldav.dto';
import { CalendarIntegrationService, type CalendarProvider } from './calendar-integration.service';

// The caller's own calendar connections for every provider: listing,
// authorize URLs, CalDAV connect, disconnect and the Outlook callback.
// The Workforce Google callback stays on CalendarIntegrationController,
// whose path Google's console registration already points at.
const PROVIDER_BY_SLUG: Record<string, CalendarProvider> = { google: 'google_calendar', outlook: 'outlook_calendar', caldav: 'caldav' };
function providerOf(slug: string): CalendarProvider {
  const p = PROVIDER_BY_SLUG[slug];
  if (!p) throw new BadRequestException('Unknown calendar provider');
  return p;
}

@ApiTags('calendar')
@ApiBearerAuth()
@Controller('me/calendar-connections')
export class CalendarConnectionsController {
  constructor(
    private readonly calendars: CalendarIntegrationService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The caller's calendar connections, and which providers this deployment offers" })
  async list(@CurrentUser() u: AuthenticatedUser) {
    return { data: await this.calendars.listConnections(u.companyId, u.id), error: null };
  }

  @Get(':provider/authorize-url')
  async authorizeUrl(@CurrentUser() u: AuthenticatedUser, @Param('provider') slug: string) {
    return { data: { url: this.calendars.getAuthorizeUrl(u.companyId, u.id, providerOf(slug), 'calendar') }, error: null };
  }

  // CalDAV has no consent screen: the user supplies the calendar's address
  // and an app password. Validated against the server (SSRF-guarded) first.
  @Post('caldav')
  @ApiOperation({ summary: 'Connect a CalDAV calendar (read-only) with its address and an app password' })
  async connectCaldav(@CurrentUser() u: AuthenticatedUser, @Body() dto: ConnectCaldavDto) {
    await this.calendars.connectCaldav(u.companyId, u.id, dto);
    return { data: { connected: true }, error: null };
  }

  @Delete(':provider')
  async disconnect(@CurrentUser() u: AuthenticatedUser, @Param('provider') slug: string) {
    await this.calendars.disconnect(u.companyId, u.id, providerOf(slug));
    return { data: { disconnected: true }, error: null };
  }

  // Microsoft redirects the browser here (no JWT); the signed state is the
  // authorization, exactly as in the Workforce Google callback. Google
  // connections come back through that existing callback instead.
  @Public()
  @Get('outlook/callback')
  @Redirect()
  @ApiOperation({ summary: 'Microsoft OAuth callback -- not called directly by API clients' })
  async outlookCallback(@Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    const to = (outcome: 'connected' | 'declined' | 'failed') =>
      ({ url: `${frontendUrl}/projects/my-calendar?calendar=${outcome}&provider=outlook_calendar`, statusCode: HttpStatus.FOUND });
    if (error || !code || !state) return to(error === 'access_denied' ? 'declined' : 'failed');
    try {
      await this.calendars.handleCallback(code, state, 'outlook_calendar');
      return to('connected');
    } catch {
      return to('failed');
    }
  }
}
