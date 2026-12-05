import { CalDavClient, CalDavError, extractCalendarData, type CalDavConfig } from './caldav-client';
import type { SafeResponse } from '../../../common/net/ssrf-guard';

const cfg: CalDavConfig = { calendarUrl: 'https://cal.example.com/u/cal/', username: 'moe', password: 'app-pass' };
const res = (status: number, body = ''): SafeResponse => ({ status, headers: {}, body: Buffer.from(body), finalUrl: cfg.calendarUrl });

const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20261205T060000Z\r\nSUMMARY:A &amp; B\r\nEND:VEVENT\r\nEND:VCALENDAR';
const multistatus = (data: string) =>
  `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:response><D:propstat><D:prop><C:calendar-data>${data}</C:calendar-data></D:prop></D:propstat></D:response></D:multistatus>`;

describe('extractCalendarData', () => {
  it('reads namespaced elements and decodes entities', () => {
    expect(extractCalendarData(multistatus(ics))[0]).toContain('SUMMARY:A & B');
  });
});

describe('CalDavClient', () => {
  it('sends Basic auth, Depth and a time-range REPORT, and parses events', async () => {
    const requester = jest.fn().mockResolvedValue(res(207, multistatus(ics)));
    const events = await new CalDavClient(requester).listEventsInRange(cfg, '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z');
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('A & B');
    const [url, opts] = requester.mock.calls[0];
    expect(url).toBe(cfg.calendarUrl);
    expect(opts.method).toBe('REPORT');
    expect(opts.headers.Authorization).toBe(`Basic ${Buffer.from('moe:app-pass').toString('base64')}`);
    expect(opts.headers.Depth).toBe('1');
    expect(String(opts.body)).toContain('<c:time-range start="20261205T000000Z" end="20261206T000000Z"/>');
    expect(String(opts.body)).toContain('<c:expand');
  });

  it('de-duplicates repeated instances', async () => {
    const requester = jest.fn().mockResolvedValue(res(207, multistatus(ics) + multistatus(ics)));
    expect(await new CalDavClient(requester).listEventsInRange(cfg, '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z')).toHaveLength(1);
  });

  it.each([401, 403])('maps %i to a credentials error', async (status) => {
    const c = new CalDavClient(jest.fn().mockResolvedValue(res(status)));
    await expect(c.listEventsInRange(cfg, '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z')).rejects.toThrow(/credentials/);
    await expect(c.validateConnection(cfg)).rejects.toBeInstanceOf(CalDavError);
  });

  it('rejects an invalid time range', async () => {
    await expect(new CalDavClient(jest.fn()).listEventsInRange(cfg, 'nope', '2026-12-06T00:00:00Z')).rejects.toThrow(/time range/);
  });

  it('validates a calendar collection and rejects other addresses', async () => {
    const ok = '<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar xmlns:c="urn:ietf:params:xml:ns:caldav"/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>';
    await expect(new CalDavClient(jest.fn().mockResolvedValue(res(207, ok))).validateConnection(cfg)).resolves.toBeUndefined();
    await expect(new CalDavClient(jest.fn().mockResolvedValue(res(404))).validateConnection(cfg)).rejects.toThrow(/not found/);
    await expect(new CalDavClient(jest.fn().mockResolvedValue(res(207, '<d:multistatus xmlns:d="DAV:"/>'))).validateConnection(cfg)).rejects.toThrow(/not a calendar/);
  });
});
