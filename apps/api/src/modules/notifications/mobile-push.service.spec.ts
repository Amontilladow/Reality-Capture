import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../../database/database.service';
import { MobilePushService, buildMobilePushPayload } from './mobile-push.service';
import { parseFcmCredentials, signJwt } from './mobile-push.senders';
import { generateKeyPairSync, createVerify } from 'node:crypto';

// SIMULATED: provider calls are mocked. Nothing here proves delivery to a real phone.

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

const note = { id: 'n1', title: 'Issue assigned', body: 'Level 3 slab', resourceType: 'issue', resourceId: 'i1', projectId: 'p1', priority: 'normal' as const };
const ok = { send: jest.fn().mockResolvedValue({ ok: true }) };

describe('buildMobilePushPayload (lock-screen privacy)', () => {
  it('the default shows only M4OS and a generic line, never the title, body or project', () => {
    const p = buildMobilePushPayload(note, 'generic');
    expect(p.title).toBe('M4OS'); expect(p.body).toBe('You have a new notification.');
    expect(JSON.stringify(p)).not.toContain('Issue assigned'); expect(JSON.stringify(p)).not.toContain('Level 3 slab');
    expect(p.data).toEqual({ notificationId: 'n1', priority: 'normal', resourceType: 'issue', resourceId: 'i1', projectId: 'p1' });
  });
  it('title and full are explicit opt-ins', () => {
    expect(buildMobilePushPayload(note, 'title').body).toBe('Issue assigned');
    expect(buildMobilePushPayload(note, 'full').body).toBe('Issue assigned\nLevel 3 slab');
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

describe('MobilePushService.sendToUser', () => {
  const devices = [{ id: 'd1', platform: 'android', token: 't1' }, { id: 'd2', platform: 'ios', token: 't2' }];
  beforeEach(() => ok.send.mockClear());

  it('does nothing and touches no database when unconfigured', async () => {
    const { svc, withTenant } = makeService();
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(0);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('sends to every enabled device of the person, each on its own platform sender, with the notification id as collapse key', async () => {
    const { svc, queries } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? devices : []);
    const android = { send: jest.fn().mockResolvedValue({ ok: true }) }; const ios = { send: jest.fn().mockResolvedValue({ ok: true }) };
    svc.withSenders(android, ios);
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(2);
    expect(android.send).toHaveBeenCalledWith('t1', expect.objectContaining({ collapseKey: 'n1', title: 'M4OS' }));
    expect(ios.send).toHaveBeenCalledWith('t2', expect.anything());
    const lookup = queries.find(q => q.sql.includes('FROM mobile_push_devices d'))!;
    expect(lookup.sql).toContain('d.enabled = true'); expect(lookup.sql).toContain('d.revoked_at IS NULL'); expect(lookup.sql).toContain('u.is_active = true');
    expect(lookup.values).toContain('u1');
  });

  it('deletes a device the provider says is invalid, and keeps sending to the others', async () => {
    const { svc, queries } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? devices : []);
    svc.withSenders({ send: jest.fn().mockResolvedValue({ ok: false, kind: 'invalid', detail: 'UNREGISTERED' }) }, ok);
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(1);
    expect(queries.some(q => q.sql.startsWith('DELETE FROM mobile_push_devices WHERE id =') && q.values[0] === 'd1')).toBe(true);
  });

  it('retries transient failures up to three attempts, then records the error without deleting', async () => {
    const { svc, queries } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? [devices[0]] : []);
    const flaky = { send: jest.fn().mockResolvedValue({ ok: false, kind: 'transient', detail: 'HTTP 503' }) };
    svc.withSenders(flaky, null);
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(0);
    expect(flaky.send).toHaveBeenCalledTimes(3);
    expect(queries.some(q => q.sql.includes('SET last_error'))).toBe(true);
    expect(queries.some(q => q.sql.startsWith('DELETE'))).toBe(false);
  });

  it('recovers when a retry succeeds, without sending a second notification to the same device', async () => {
    const { svc } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? [devices[0]] : []);
    const s = { send: jest.fn().mockResolvedValueOnce({ ok: false, kind: 'transient', detail: 'x' }).mockResolvedValueOnce({ ok: true }) };
    svc.withSenders(s, null);
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(1);
    expect(s.send).toHaveBeenCalledTimes(2);
  });

  it('never throws when the database fails', async () => {
    const { svc, withTenant } = makeService();
    svc.withSenders(ok, ok);
    (withTenant as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.sendToUser('c1', 'u1', note)).resolves.toBe(0);
  });

  it('skips a platform whose credentials are missing', async () => {
    const { svc } = makeService({}, (q) => q.sql.includes('FROM mobile_push_devices d') ? devices : []);
    svc.withSenders(ok, null);
    expect(await svc.sendToUser('c1', 'u1', note)).toBe(1);
  });
});

describe('MobilePushService device management', () => {
  const reg = { installationId: 'inst1', platform: 'android' as const, token: 'tok', deviceName: 'Pixel', appVersion: '1.0' };

  it('registers by (user, installation) so a refreshed token replaces the old row, and removes the same token from any other account', async () => {
    const { svc, queries } = makeService({}, (q) => q.sql.includes('SELECT revoked_at') ? [] : q.sql.startsWith('INSERT') ? [{ id: 'd1' }] : []);
    await svc.register('c1', 'u1', reg);
    const del = queries.find(q => q.sql.startsWith('DELETE FROM mobile_push_devices WHERE token'))!;
    expect(del.sql).toContain('NOT (user_id'); expect(del.values).toEqual(['tok', 'u1', 'inst1']);
    const ins = queries.find(q => q.sql.startsWith('INSERT'))!;
    expect(ins.sql).toContain('ON CONFLICT (user_id, installation_id) DO UPDATE');
  });

  it('refuses to re-register an installation that was revoked', async () => {
    const { svc } = makeService({}, (q) => q.sql.includes('SELECT revoked_at') ? [{ revokedAt: new Date() }] : []);
    await expect(svc.register('c1', 'u1', reg)).rejects.toMatchObject({ response: { code: 'DEVICE_REVOKED' } });
  });

  it('a normal user lists only their own phones; a company admin lists the company', async () => {
    const a = makeService(); await a.svc.list('c1', 'u1', 'civil_engineer');
    expect(a.queries[0].values).toContain('u1');
    const b = makeService(); await b.svc.list('c1', 'u1', 'company_admin');
    expect(b.queries[0].values).not.toContain('u1');
  });

  it("blocks changing another person's phone unless company admin", async () => {
    const owner = makeService({}, () => [{ id: 'd9', userId: 'someone-else' }]);
    await expect(owner.svc.revoke('c1', 'u1', 'civil_engineer', 'd9')).rejects.toMatchObject({ response: { code: 'NOT_DEVICE_OWNER' } });
    await expect(owner.svc.revoke('c1', 'u1', 'company_admin', 'd9')).resolves.toBeUndefined();
    const missing = makeService({}, () => []);
    await expect(missing.svc.setEnabled('c1', 'u1', 'company_admin', 'nope', false)).rejects.toMatchObject({ response: { code: 'DEVICE_NOT_FOUND' } });
  });

  it('revoke disables the row and blanks its token so it can never be sent to again', async () => {
    const s = makeService({}, () => [{ id: 'd1', userId: 'u1' }]);
    await s.svc.revoke('c1', 'u1', 'civil_engineer', 'd1');
    const upd = s.queries.find(q => q.sql.startsWith('UPDATE mobile_push_devices SET revoked_at'))!;
    expect(upd.sql).toContain("enabled = false"); expect(upd.sql).toContain("token = 'revoked:'");
  });
});
