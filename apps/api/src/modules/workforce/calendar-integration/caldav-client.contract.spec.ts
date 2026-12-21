import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalDavClient, type CalDavConfig, type CalDavRequester } from './caldav-client';

/**
 * Contract test against a real Radicale server. Runs only when the
 * `radicale` module is importable by python3 (CI installs it with pip);
 * otherwise the suite is skipped. Talks plain http to localhost, so it
 * deliberately bypasses the SSRF guard (which is tested on its own).
 */
const hasRadicale = spawnSync('python3', ['-c', 'import radicale']).status === 0;
const d = hasRadicale ? describe : describe.skip;
const PORT = 5299;
const BASE = `http://127.0.0.1:${PORT}`;

const plain: CalDavRequester = (url, o) =>
  new Promise((resolve, reject) => {
    const len = o.body ? { 'Content-Length': String(Buffer.byteLength(o.body)) } : {};
    const req = httpRequest(url, { method: o.method, headers: { ...o.headers, ...len } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), finalUrl: url }));
    });
    req.on('error', reject);
    if (o.body) req.write(o.body);
    req.end();
  });

const AUTH = `Basic ${Buffer.from('moe:secret').toString('base64')}`;

async function send(method: string, path: string, body?: string, headers: Record<string, string> = {}) {
  return plain(`${BASE}${path}`, { method, headers: { 'Content-Type': 'text/calendar', Authorization: AUTH, ...headers }, body });
}

const vevent = (lines: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\nBEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

d('CalDavClient against Radicale', () => {
  let proc: ChildProcess;
  let dir: string;
  const cfg: CalDavConfig = { calendarUrl: `${BASE}/moe/work/`, username: 'moe', password: 'secret' };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'radicale-'));
    const htpasswd = join(dir, 'users');
    writeFileSync(htpasswd, 'moe:secret\n');
    proc = spawn('python3', ['-m', 'radicale', '--server-hosts', `127.0.0.1:${PORT}`, '--auth-type', 'htpasswd', '--auth-htpasswd-filename', htpasswd, '--auth-htpasswd-encryption', 'plain', '--storage-filesystem-folder', join(dir, 'data')], { stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      try { await send('OPTIONS', '/'); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
    await send('MKCALENDAR', '/moe/work/');
    await send('PUT', '/moe/work/timed.ics', vevent(['UID:timed1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261205T060000Z', 'DTEND:20261205T070000Z', 'SUMMARY:Design review']));
    await send('PUT', '/moe/work/allday.ics', vevent(['UID:allday1', 'DTSTAMP:20261201T000000Z', 'DTSTART;VALUE=DATE:20261205', 'DTEND;VALUE=DATE:20261206', 'SUMMARY:Site holiday']));
    await send('PUT', '/moe/work/cancelled.ics', vevent(['UID:cancel1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261205T080000Z', 'DTEND:20261205T090000Z', 'STATUS:CANCELLED', 'SUMMARY:Cancelled one']));
    await send('PUT', '/moe/work/daily.ics', vevent(['UID:daily1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261203T050000Z', 'DTEND:20261203T053000Z', 'RRULE:FREQ=DAILY;COUNT=10', 'SUMMARY:Daily standup']));
  }, 30_000);

  afterAll(() => {
    proc?.kill();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('rejects a wrong password', async () => {
    await expect(new CalDavClient(plain).validateConnection({ ...cfg, password: 'nope' })).rejects.toThrow(/credentials/);
  });

  it('validates the calendar collection', async () => {
    await expect(new CalDavClient(plain).validateConnection(cfg)).resolves.toBeUndefined();
  });

  it('reads timed, all-day and recurring events for one day, without cancelled ones', async () => {
    const events = await new CalDavClient(plain).listEventsInRange(cfg, '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z');
    const titles = events.map((e) => e.title).sort();
    expect(titles).toEqual(['Daily standup', 'Design review', 'Site holiday']);
    expect(events.find((e) => e.title === 'Design review')?.start).toBe('2026-12-05T06:00:00Z');
    expect(events.find((e) => e.title === 'Site holiday')?.allDay).toBe(true);
    expect(events.find((e) => e.title === 'Daily standup')?.start).toBe('2026-12-05T05:00:00Z');
  });
});
