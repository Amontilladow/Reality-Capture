import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { requestJson } from '../../../common/http/request-json';
import { MicrosoftIdentity, expiresAtFrom, type MicrosoftTokenResponse } from '../../../common/oauth/microsoft-identity';
import type { OAuthTokens } from './google-calendar-client';
import type { ExternalCalendarEvent } from './google-calendar-client';

// Read-only Outlook (Microsoft 365) calendar over Microsoft Graph, on the
// same Entra app registration the Outlook email integration already uses
// (MICROSOFT_OAUTH_CLIENT_ID/SECRET/TENANT), with its own redirect URI,
// since a calendar connection is a separate consent with a separate scope
// (Calendars.Read: read the user's own events, nothing else). Raw HTTP,
// same as google-calendar-client.ts; not unit-tested against the live API
// for the same reason (no real credentials here); the service's tests
// cover everything around it with this client mocked.
const SCOPES = 'offline_access https://graph.microsoft.com/Calendars.Read';

@Injectable()
export class OutlookCalendarClient {
  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>('microsoftGraph.clientId') && this.config.get<string>('microsoftGraph.calendarRedirectUri'));
  }

  private get identity(): MicrosoftIdentity {
    return new MicrosoftIdentity({
      tenant: this.config.get<string>('microsoftGraph.tenant') || 'organizations',
      clientId: this.config.get<string>('microsoftGraph.clientId') ?? '',
      clientSecret: this.config.get<string>('microsoftGraph.clientSecret') ?? '',
      redirectUri: this.config.get<string>('microsoftGraph.calendarRedirectUri') ?? '',
      scopes: SCOPES,
      prompt: 'select_account',
    });
  }

  buildAuthorizeUrl(state: string): string {
    return this.identity.authorizeUrl(state);
  }

  async exchangeCodeForTokens(code: string): Promise<OAuthTokens> {
    return toTokens(await this.identity.exchangeCode(code));
  }

  async refreshAccessToken(refreshToken: string): Promise<OAuthTokens> {
    const res = await this.identity.refresh(refreshToken);
    return { ...toTokens(res), refreshToken: res.refresh_token ?? refreshToken };
  }

  /** Events overlapping [timeMin, timeMax), times returned in UTC. */
  async listEventsInRange(accessToken: string, timeMin: string, timeMax: string): Promise<ExternalCalendarEvent[]> {
    const params = new URLSearchParams({
      startDateTime: timeMin,
      endDateTime: timeMax,
      $select: 'id,subject,start,end,isAllDay,isCancelled,webLink,location',
      $orderby: 'start/dateTime',
      $top: '250',
    });
    const res = await requestJson<{ value?: unknown[] }>(`https://graph.microsoft.com/v1.0/me/calendarView?${params.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' },
      timeoutMs: 15_000,
    });
    const items = (res.value ?? []) as Array<{
      id: string; subject?: string; isAllDay?: boolean; isCancelled?: boolean; webLink?: string;
      start?: { dateTime?: string }; end?: { dateTime?: string }; location?: { displayName?: string };
    }>;
    return items
      .filter((e) => !e.isCancelled && e.start?.dateTime)
      .map((e) => ({
        id: e.id,
        title: e.subject || '(No title)',
        allDay: Boolean(e.isAllDay),
        // Graph returns UTC wall time without a zone suffix when asked for UTC.
        start: e.isAllDay ? e.start!.dateTime!.slice(0, 10) : `${e.start!.dateTime!.replace(/\.\d+$/, '')}Z`,
        end: e.end?.dateTime ? (e.isAllDay ? e.end.dateTime.slice(0, 10) : `${e.end.dateTime.replace(/\.\d+$/, '')}Z`) : null,
        url: e.webLink ?? null,
        location: e.location?.displayName || null,
      }));
  }
}

function toTokens(res: MicrosoftTokenResponse): OAuthTokens {
  return { accessToken: res.access_token, refreshToken: res.refresh_token, expiresAt: expiresAtFrom(res) };
}
