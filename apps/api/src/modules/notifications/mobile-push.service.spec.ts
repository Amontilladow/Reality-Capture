import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../../database/database.service';
import { MobilePushService, buildMobilePushPayload } from './mobile-push.service';
import { parseFcmCredentials, signJwt } from './mobile-push.senders';
import { generateKeyPairSync, createVerify } from 'node:crypto';

// SIMULATED: provider calls are mocked and the database is a SQL-text mock. Lifecycle, isolation and idempotency
// against a real database (with row-level security enforced) are in mobile-push-devices.db.spec.ts.

type Q = { sql: string; values: unknown[] };

function makeService(env: Record<string, string | undefined> = {}, resultsFor: (q: Q) => unknown[] = () => []) {
  const config = { get: jest.fn((k: string) => env[k]) } as unknown as ConfigService;
  const queries: Q[] = [];
  const withTenant = jest.fn((_c: string, cb: (sql: unknown) => unknown) => cb(((strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = { sql: strings.join('?').replace(/\s+/g, ' ').trim(), values };
    queries.push(q);
    return Promise.resolve(resultsFor(q));
  }) as unknown));
  const svc = new MobilePushService(config, { withTenant } as unknown as DatabaseService);
  svc.retryDelayMs = 0;
  return { svc, queries, withTenant };
}

const note = { id: 'n1', title: 'Issue assigned', body: 'Level 3 slab, Tower B', resourceType: 'issue', resourceId: 'i1', projectId: 'p1', priority: 'normal' as const };
const devicesRows = [{ id: 'd1', platform: 'android', token: 't1' }, { id: 'd2', platform: 'ios', token: 't2' }];
const lookup = (devices: unknown[]) => (q: Q) => q.sql.includes('FROM mobile_push_devices d') ? devices : q.sql.includes('SET last_notification_id = ?') && q.sql.includes('RETURNING') ? [{ id: 'claimed' }] : [];
const ok = () => ({ send: jest.fn().mockResolvedValue({ ok: true }) });
const failing = (kind: string) => ({ send: jest.fn().mockResolvedValue({ ok: false, kind, detail: kind }) });

describe('lock-screen privacy (native)', () => {
  it('default shows only M4OS and a generic line: nothing from the title, body or project', () => {
    const p = buildMobilePushPayload(note, 'generic');
    expect(p.title).toBe('M4OS'); expect(p.body).toBe('You have a new notification.');
    const visible = JSON.stringify({ title: p.title, body: p.body });
    for (const secret of ['Issue assigned', 'Level 3', 'Tower B']) expect(visible).not.toContain(secret);
  });
  it('the notification id stays in data so the app can load the exact record; only opaque ids travel', () => {
    expect(buildMobilePushPayload(note, 'generic').data).toEqual({ notificationId: 'n1', priority: 'normal', resourceType: 'issue', resourceId: 'i1', projectId: 'p1' });
  });
  it('title and full are explicit opt-ins', () => {
    expect(buildMobilePushPayload(note, 'title').body).toBe('Issue assigned');
    expect(buildMobilePushPayload(note, 'full').body).toBe('Issue assigned\nLevel 3 slab, Tower B');
  });
});

describe('credentials and signing', () => {
  it('stays off without credentials and accepts raw or base64 service-account JSON', () => {
    expect(makeService().svc.isConfigured()).toBe(false);
    const json = JSON.stringify({ project_id: 'p', client_email: 'e@x', private_key: 'k' });
    expect(parseFcmCredentials(json)?.projectId).toBe('p');
    expect(parseFcmCredentials(Buffer.from(json).toString('base64'))?.clientEmail).toBe('e@x');
    expect(parseFcmCredentials('garbage')).toBeNull();
    expect(parseFcmCredentials(JSON.stringify({ project_id: 'p' }))).toBeNull();
  });
  it('signs a verifiable RS256 JWT and a raw-signature ES256 JWT', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = signJwt({ alg: 'RS256' }, { a: 1 }, rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, 'RS256');
    const [h, c, s] = jwt.split('.');
    const v = createVerify('RSA-SHA256'); v.update(`${h}.${c}`);
    expect(v.verify(rsa.publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const es = signJwt({ alg: 'ES256' }, { a: 1 }, ec.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, 'ES256');
    expect(Buffer.from(es.split('.')[2], 'base64url').length).toBe(64);
  });
});

describe('MobilePushService.deliver', () => {
  it('does nothing and touches no database when unconfigured', async () => {
    const { svc, withTenant } = makeService();
    expect((await svc.deliver('c1', 'u1', note)).sent).toBe(0);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('sends to every enabled phone of an active person, the notification id as display tag (not a collapse key)', async () => {
    const { svc, queries } = makeService({}, lookup(devicesRows));
    const a = ok(); const i = ok(); svc.withSenders(a, i);
    expect((await svc.deliver('c1', 'u1', note)).sent).toBe(2);
    expect(a.send).toHaveBeenCalledWith('t1', expect.objectContaining({ dedupeTag: 'n1', title: 'M4OS', body: 'You have a new notification.' }));
    expect(a.send.mock.calls[0][1]).not.toHaveProperty('collapseKey');
    const q = queries.find(x => x.sql.includes('FROM mobile_push_devices d'))!;
    for (const part of ['d.enabled = true', 'd.revoked_at IS NULL', 'u.is_active = true']) expect(q.sql).toContain(part);
  });

  it('skips a device already handed this notification (duplicate prevention) without calling the provider', async () => {
    const { svc } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? [devicesRows[0]] : []); // claim returns no row
    const a = ok(); svc.withSenders(a, null);
    const r = await svc.deliver('c1', 'u1', note);
    expect(r).toMatchObject({ sent: 0, skipped: 1 }); expect(a.send).not.toHaveBeenCalled();
  });

  it('removes a token the provider says is dead, and still serves the other device', async () => {
    const { svc, queries } = makeService({}, lookup(devicesRows));
    svc.withSenders(failing('invalid'), ok());
    const r = await svc.deliver('c1', 'u1', note);
    expect(r).toMatchObject({ sent: 1, invalid: 1 });
    expect(queries.some(q => q.sql.startsWith('DELETE FROM mobile_push_devices WHERE id =') && q.values[0] === 'd1')).toBe(true);
  });

  it('retries only transient and rate-limit failures; never invalid, auth or other', async () => {
    for (const [kind, calls] of [['transient', 3], ['rate_limited', 3], ['invalid', 1], ['auth', 1], ['other', 1]] as const) {
      const { svc } = makeService({}, lookup([devicesRows[0]]));
      const s = failing(kind); svc.withSenders(s, null);
      await svc.deliver('c1', 'u1', note, 'generic', 3);
      expect(s.send).toHaveBeenCalledTimes(calls);
    }
  });

  it('a failed delivery releases the claim and keeps the device; rejected credentials are not a reason to delete a token', async () => {
    const { svc, queries } = makeService({}, lookup([devicesRows[0]]));
    svc.withSenders(failing('auth'), null);
    const r = await svc.deliver('c1', 'u1', note);
    expect(r).toMatchObject({ sent: 0, failed: 1, retryable: 0 });
    expect(queries.some(q => q.sql.includes('SET last_error') && q.sql.includes('last_notification_id = CASE'))).toBe(true);
    expect(queries.some(q => q.sql.startsWith('DELETE'))).toBe(false);
  });

  it('reports transient failures as retryable so the queue job can retry; one bad device never blocks another', async () => {
    const { svc } = makeService({}, lookup(devicesRows));
    svc.withSenders(failing('transient'), ok());
    expect(await svc.deliver('c1', 'u1', note)).toMatchObject({ sent: 1, retryable: 1 });
  });

  it('a sender that throws is contained to its own device', async () => {
    const { svc } = makeService({}, lookup(devicesRows));
    svc.withSenders({ send: jest.fn().mockRejectedValue(new Error('boom')) }, ok());
    expect(await svc.deliver('c1', 'u1', note)).toMatchObject({ sent: 1, failed: 1 });
  });

  it('never throws when the database fails', async () => {
    const { svc, withTenant } = makeService();
    svc.withSenders(ok(), ok());
    (withTenant as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.deliver('c1', 'u1', note)).resolves.toMatchObject({ sent: 0 });
  });

  it('skips a platform whose credentials are missing', async () => {
    const { svc } = makeService({}, lookup(devicesRows));
    svc.withSenders(ok(), null);
    expect((await svc.deliver('c1', 'u1', note)).sent).toBe(1);
  });
});
