import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { requestJson } from '../../../common/http/request-json';
import { GoogleIdentity } from '../../../common/oauth/google-identity';

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string; // absent on a refresh response: Google only issues a new refresh token on the initial grant
  expiresAt: string;
}

export interface CalendarEventSummary {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
}

// An event from the user's own external calendar, for the personal
// calendar view: an all-day event carries a YYYY-MM-DD start; a timed one
// an ISO instant.
export interface ExternalCalendarEvent {
  id: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string | null;
  url: string | null;
  location: string | null;
}

// Thin wrapper over Google's OAuth token endpoint and Calendar API v3;
// deliberately no `googleapis` SDK dependency, same "raw HTTP client over a
// heavy vendor SDK" preference this codebase already applies elsewhere
// (the desktop agent's api-client.ts, apps/browser-extension). Not
// unit-tested: this is network glue talking to a live third-party API this
// sandbox has no real credentials or network access to verify against;
// see calendar-integration.service.ts's own tests for what actually is
// covered (the DB-facing logic, with this client mocked).
@Injectable()
export class GoogleCalendarClient {
  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>('googleCalendar.clientId') && this.config.get<string>('googleCalendar.redirectUri'));
  }

  private get identity(): GoogleIdentity {
    return new GoogleIdentity({
      clientId: this.config.get<string>('googleCalendar.clientId') ?? '',
      clientSecret: this.config.get<string>('googleCalendar.clientSecret') ?? '',
      redirectUri: this.config.get<string>('googleCalendar.redirectUri') ?? '',
      scopes: 'https://www.googleapis.com/auth/calendar.readonly',
    });
  }

  buildAuthorizeUrl(state: string): string {
    return this.identity.authorizeUrl(state);
  }

  async exchangeCodeForTokens(code: string): Promise<OAuthTokens> {
    return this.toTokens(await this.identity.exchangeCode(code));
  }

  async refreshAccessToken(refreshToken: string): Promise<OAuthTokens> {
    return this.toTokens(await this.identity.refresh(refreshToken));
  }

  async listEvents(accessToken: string, timeMin: string, timeMax: string): Promise<CalendarEventSummary[]> {
    const params = new URLSearchParams({
      timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime',
    });
    const res = await this.getEvents(accessToken, params);

    const items = (res.items ?? []) as Array<{ id: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }>;
    return items
      .filter((item) => item.start?.dateTime && item.end?.dateTime) // skip all-day events: they have `date`, not `dateTime`, and no meaningful start/end time to track
      .map((item) => ({
        id: item.id,
        title: item.summary ?? '(No title)',
        startTime: item.start!.dateTime!,
        endTime: item.end!.dateTime!,
      }));
  }

  /** Every event (all-day included) overlapping [timeMin, timeMax). */
  async listEventsInRange(accessToken: string, timeMin: string, timeMax: string): Promise<ExternalCalendarEvent[]> {
    const params = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    const res = await this.getEvents(accessToken, params);
    const items = (res.items ?? []) as Array<{
      id: string; summary?: string; status?: string; htmlLink?: string; location?: string;
      start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
    }>;
    return items
      .filter((e) => e.status !== 'cancelled' && (e.start?.dateTime || e.start?.date))
      .map((e) => ({
        id: e.id,
        title: e.summary ?? '(No title)',
        allDay: !e.start?.dateTime,
        start: e.start?.dateTime ?? e.start!.date!,
        end: e.end?.dateTime ?? e.end?.date ?? null,
        url: e.htmlLink ?? null,
        location: e.location ?? null,
      }));
  }

  private getEvents(accessToken: string, params: URLSearchParams): Promise<{ items?: unknown[] }> {
    return requestJson(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`, {
      method: 'GET', headers: { Authorization: `Bearer ${accessToken}` }, timeoutMs: 15_000,
    });
  }

  private toTokens(data: { access_token: string; refresh_token?: string; expires_in: number }): OAuthTokens {
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    };
  }
}
