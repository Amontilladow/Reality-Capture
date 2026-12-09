import type { ExternalCalendarEvent } from './google-calendar-client';

/**
 * Minimal iCalendar (RFC 5545) reader for the CalDAV adapter. It reads
 * VEVENTs only. Recurring events are expected to arrive already expanded by
 * the server (CalDAV calendar-data expand); no RRULE expansion happens here.
 */

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  const raw = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) out[out.length - 1] += line.slice(1);
    else out.push(line);
  }
  return out.filter((l) => l.length > 0);
}

function parseProp(line: string): Prop | null {
  // The value starts at the first colon outside a quoted parameter value.
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.split(';');
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: parts[0].toUpperCase(), params, value };
}

function unescapeText(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

/** Offset (ms) of `tz` from UTC at the given UTC instant. */
function tzOffsetMs(utcMs: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

function localToUtcIso(y: number, mo: number, d: number, h: number, mi: number, s: number, tz?: string): string {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  if (!tz) return new Date(naive).toISOString().replace('.000Z', 'Z');
  try {
    let guess = naive - tzOffsetMs(naive, tz);
    guess = naive - tzOffsetMs(guess, tz);
    return new Date(guess).toISOString().replace('.000Z', 'Z');
  } catch {
    return new Date(naive).toISOString().replace('.000Z', 'Z'); // unknown zone: treat as UTC
  }
}

/** Returns { value, allDay } where value is "YYYY-MM-DD" or a UTC ISO string. */
export function parseIcalDate(p: Prop): { value: string; allDay: boolean } | null {
  const v = p.value.trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return { value: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]];
  if (m[7] === 'Z') return { value: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`, allDay: false };
  return { value: localToUtcIso(y, mo, d, h, mi, s, p.params.TZID), allDay: false };
}

function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Parse every VEVENT in one or more VCALENDAR blobs. Cancelled events are dropped. */
export function parseIcsEvents(ics: string): ExternalCalendarEvent[] {
  const lines = unfold(ics);
  const events: ExternalCalendarEvent[] = [];
  let cur: Prop[] | null = null;
  for (const line of lines) {
    const up = line.toUpperCase();
    if (up === 'BEGIN:VEVENT') { cur = []; continue; }
    if (up === 'END:VEVENT') {
      if (cur) {
        const ev = toEvent(cur);
        if (ev) events.push(ev);
      }
      cur = null;
      continue;
    }
    if (cur) {
      const p = parseProp(line);
      if (p) cur.push(p);
    }
  }
  return events;
}

function toEvent(props: Prop[]): ExternalCalendarEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  if (get('STATUS')?.value.trim().toUpperCase() === 'CANCELLED') return null;
  const dtstart = get('DTSTART');
  if (!dtstart) return null;
  const start = parseIcalDate(dtstart);
  if (!start) return null;

  let end: string | null = null;
  const dtend = get('DTEND');
  const dur = get('DURATION');
  if (dtend) {
    end = parseIcalDate(dtend)?.value ?? null;
  } else if (dur && !start.allDay) {
    const m = dur.value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (m) {
      const ms = ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) * 1000;
      end = new Date(Date.parse(start.value) + ms).toISOString().replace('.000Z', 'Z');
    }
  } else if (start.allDay) {
    end = addDays(start.value, 1); // RFC 5545: an all-day event with no DTEND lasts one day
  }

  const uid = get('UID')?.value.trim() ?? '';
  const rid = get('RECURRENCE-ID')?.value.trim();
  const id = `${uid || 'event'}${rid ? `#${rid}` : `#${start.value}`}`;
  const url = get('URL')?.value.trim();
  const location = get('LOCATION');
  return {
    id,
    title: unescapeText(get('SUMMARY')?.value ?? '').trim() || '(No title)',
    allDay: start.allDay,
    start: start.value,
    end,
    url: url || null,
    location: location ? unescapeText(location.value).trim() || null : null,
  };
}
