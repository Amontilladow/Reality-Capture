import { Inject, Injectable, Optional } from '@nestjs/common';
import { safeRequest, type SafeRequestOptions, type SafeResponse } from '../../../common/net/ssrf-guard';
import type { ExternalCalendarEvent } from './google-calendar-client';
import { parseIcsEvents } from './ical';

export interface CalDavConfig {
  /** Full https URL of one calendar collection. */
  calendarUrl: string;
  username: string;
  /** An app password. Never the account's main password. */
  password: string;
}

export const CALDAV_REQUESTER = Symbol('CALDAV_REQUESTER');

export type CalDavRequester = (url: string, options: SafeRequestOptions) => Promise<SafeResponse>;

export class CalDavError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'CalDavError';
  }
}

function toBasicUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new CalDavError('Invalid time range');
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function decodeXml(s: string): string {
  return s
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .replace(/&#13;|&#xD;/gi, '\r')
    .replace(/&#10;|&#xA;/gi, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Pull the text of every calendar-data element out of a 207 multistatus body. */
export function extractCalendarData(xml: string): string[] {
  const out: string[] = [];
  const re = /<(?:[\w-]+:)?calendar-data\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?calendar-data>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(decodeXml(m[1].trim()));
  return out;
}

/**
 * Read-only CalDAV client. All traffic goes through the SSRF guard unless a
 * test supplies its own requester.
 */
@Injectable()
export class CalDavClient {
  private readonly requester: CalDavRequester;

  constructor(@Optional() @Inject(CALDAV_REQUESTER) requester?: CalDavRequester) {
    this.requester = requester ?? safeRequest;
  }

  private headers(cfg: CalDavConfig, body: string, extra: Record<string, string> = {}): Record<string, string> {
    const token = Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64');
    return {
      Authorization: `Basic ${token}`,
      'Content-Type': 'application/xml; charset=utf-8',
      // Some CalDAV servers reject chunked request bodies.
      'Content-Length': String(Buffer.byteLength(body)),
      ...extra,
    };
  }

  /** Checks the URL and credentials with a PROPFIND on the calendar collection. */
  async validateConnection(cfg: CalDavConfig): Promise<void> {
    const body =
      '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>';
    const res = await this.requester(cfg.calendarUrl, {
      method: 'PROPFIND',
      headers: this.headers(cfg, body, { Depth: '0' }),
      body,
    });
    if (res.status === 401 || res.status === 403) throw new CalDavError('The calendar server rejected the credentials', res.status);
    if (res.status === 404) throw new CalDavError('Calendar not found at that address', res.status);
    if (res.status !== 207) throw new CalDavError(`Unexpected response from the calendar server (${res.status})`, res.status);
    if (!/calendar/i.test(res.body.toString('utf8'))) throw new CalDavError('That address is not a calendar collection');
  }

  /** Events overlapping [timeMin, timeMax). Recurrences are expanded by the server. */
  async listEventsInRange(cfg: CalDavConfig, timeMin: string, timeMax: string): Promise<ExternalCalendarEvent[]> {
    const start = toBasicUtc(timeMin);
    const end = toBasicUtc(timeMax);
    const body =
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
      `<d:prop><c:calendar-data><c:expand start="${start}" end="${end}"/></c:calendar-data></d:prop>` +
      '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
      `<c:time-range start="${start}" end="${end}"/>` +
      '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>';
    const res = await this.requester(cfg.calendarUrl, {
      method: 'REPORT',
      headers: this.headers(cfg, body, { Depth: '1' }),
      body,
    });
    if (res.status === 401 || res.status === 403) throw new CalDavError('The calendar server rejected the credentials', res.status);
    if (res.status !== 207) throw new CalDavError(`Unexpected response from the calendar server (${res.status})`, res.status);

    const events = extractCalendarData(res.body.toString('utf8')).flatMap((ics) => parseIcsEvents(ics));
    const seen = new Set<string>();
    return events
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 250);
  }
}
