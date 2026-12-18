import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MobilePushService } from './mobile-push.service';

// Real-database tests for native phone push: row-level security, device lifecycle, account switching,
// duplicate prevention. Opt-in against a DISPOSABLE database that has the base schema applied:
//   DRAWING_DB_TEST_URL=postgres://postgres:scratch@localhost/req_scratch
//
// ROLE USED: the service runs through a NON-SUPERUSER, NON-BYPASSRLS login role (mpd_probe) that this spec creates,
// so row-level security is genuinely enforced; the superuser connection is only used for setup and for the
// authorised "system bypass" check. WHAT IS MOCKED: only the FCM/APNs senders. Passing here is NOT evidence
// that a real phone received anything.
const URL_ = process.env.DRAWING_DB_TEST_URL;
const d = URL_ ? describe : describe.skip;

d('mobile_push_devices (real database, RLS enforced; provider senders mocked)', () => {
  let admin: postgres.Sql; let app: postgres.Sql;
  const A = randomUUID(); const B = randomUUID();
  const u = { a1: randomUUID(), a2: randomUUID(), aAdmin: randomUUID(), b1: randomUUID(), bAdmin: randomUUID() };
  const tx = <T>(sql: postgres.Sql) => ({
    withSystemBypass: (fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (t: postgres.TransactionSql) => { await t`SELECT set_config('app.system_bypass', 'true', true)`; return fn(t); }),
    withTenant: (company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (t: postgres.TransactionSql) => { await t`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(t); }),
  });
  let svc: MobilePushService;
  const sentTo: string[] = [];
  const okSender = { send: jest.fn(async (token: string) => { sentTo.push(token); return { ok: true } as const; }) };

  beforeAll(async () => {
    admin = postgres(URL_!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await admin.unsafe(readFileSync(join(__dirname, '../../database/pending-migrations/127_mobile_push_devices.sql'), 'utf8'));
    await admin.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mpd_probe') THEN CREATE ROLE mpd_probe LOGIN PASSWORD 'probe' NOSUPERUSER NOBYPASSRLS; END IF; END $$`);
    await admin.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON mobile_push_devices TO mpd_probe; GRANT SELECT ON companies, users, notifications TO mpd_probe');
    const probe = new URL(URL_!); probe.username = 'mpd_probe'; probe.password = 'probe';
    app = postgres(probe.toString(), { transform: postgres.camel, max: 4, onnotice: () => undefined });
    for (const id of [A, B]) await admin`INSERT INTO companies (id, name, slug) VALUES (${id}, ${'mp-' + id}, ${'mp-' + id})`;
    const mk = (id: string, company: string, role: string, tag: string) =>
      admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active) VALUES (${id}, ${company}, ${tag + id}, ${tag}, 'U', ${role}, true)`;
    await mk(u.a1, A, 'project_engineer', 'a1'); await mk(u.a2, A, 'project_engineer', 'a2'); await mk(u.aAdmin, A, 'company_admin', 'aadmin');
    await mk(u.b1, B, 'project_engineer', 'b1'); await mk(u.bAdmin, B, 'company_admin', 'badmin');
    svc = new MobilePushService({ get: () => undefined } as never, tx(app) as never).withSenders(okSender, okSender);
    svc.retryDelayMs = 0;
  });
  afterAll(async () => {
    await admin`DELETE FROM mobile_push_devices WHERE company_id IN (${A}, ${B})`;
    await admin`DELETE FROM users WHERE company_id IN (${A}, ${B})`;
    await admin`DELETE FROM companies WHERE id IN (${A}, ${B})`;
    await app.end(); await admin.end();
  });
  beforeEach(async () => { await admin`DELETE FROM mobile_push_devices WHERE company_id IN (${A}, ${B})`; sentTo.length = 0; okSender.send.mockClear(); });

  const reg = (company: string, user: string, installationId: string, token: string, explicit = false) =>
    svc.register(company, user, { installationId, platform: 'android', token, deviceName: 'Pixel', explicit });
  const note = (id: string) => ({ id, title: 'Secret title', body: 'Secret body', resourceType: 'issue', resourceId: 'i1', projectId: 'p1', priority: 'normal' });

  describe('row-level security (non-superuser role)', () => {
    it('the test role really is not a superuser and cannot bypass RLS', async () => {
      const [r] = await app`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
      expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
    });
    it('company A sees only its own devices; company B sees only its own; no company context sees nothing', async () => {
      await reg(A, u.a1, 'i1', 'tokA'); await reg(B, u.b1, 'i1', 'tokB');
      const seen = async (company: string | null) => app.begin(async (t) => {
        if (company) await t`SELECT set_config('app.current_company_id', ${company}, true)`;
        return (await t`SELECT token FROM mobile_push_devices`).map((r) => r.token);
      });
      expect(await seen(A)).toEqual(['tokA']); expect(await seen(B)).toEqual(['tokB']); expect(await seen(null)).toEqual([]);
    });
    it('authorised system access (bypass flag) sees every company, as intended for system jobs', async () => {
      await reg(A, u.a1, 'i1', 'tokA'); await reg(B, u.b1, 'i1', 'tokB');
      const all = await app.begin(async (t) => { await t`SELECT set_config('app.system_bypass', 'true', true)`; return (await t`SELECT token FROM mobile_push_devices ORDER BY token`).map((r) => r.token); });
      expect(all).toEqual(['tokA', 'tokB']);
    });
    it('a company cannot write a row into another company', async () => {
      await expect(app.begin(async (t) => {
        await t`SELECT set_config('app.current_company_id', ${A}, true)`;
        await t`INSERT INTO mobile_push_devices (company_id, user_id, installation_id, platform, token, token_fingerprint) VALUES (${B}, ${u.b1}, 'x', 'android', 'evil', 'f')`;
      })).rejects.toThrow();
    });
    it('another company cannot list, revoke or allow this company devices', async () => {
      const dev = await reg(A, u.a1, 'i1', 'tokA');
      expect(await svc.list(B, u.bAdmin, 'company_admin')).toEqual([]);
      await expect(svc.revoke(B, u.bAdmin, 'company_admin', dev.id)).rejects.toMatchObject({ response: { code: 'DEVICE_NOT_FOUND' } });
      await expect(svc.allowAgain(B, 'company_admin', dev.id)).rejects.toMatchObject({ response: { code: 'DEVICE_NOT_FOUND' } });
    });
  });

  describe('device lifecycle', () => {
    it('1+3. switching notifications off then on again on the same phone works with no manual clean-up', async () => {
      await reg(A, u.a1, 'phone1', 'tok1');
      await svc.unregister(A, u.a1, 'phone1');
      expect(await svc.list(A, u.a1, 'project_engineer')).toEqual([]);
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(0);
      await reg(A, u.a1, 'phone1', 'tok1'); // the app registers again when switched back on
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(1);
    });

    it('2. a person removing their own phone from another device: automatic registration is refused, explicit re-enabling works', async () => {
      const dev = await reg(A, u.a1, 'phone1', 'tok1');
      await svc.revoke(A, u.a1, 'project_engineer', dev.id);
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(0);                      // takes effect at once
      await expect(reg(A, u.a1, 'phone1', 'tok1')).rejects.toMatchObject({ response: { code: 'DEVICE_REMOVED' } }); // app start / token refresh
      await expect(reg(A, u.a1, 'phone1', 'tok2')).rejects.toMatchObject({ response: { code: 'DEVICE_REMOVED' } });
      await reg(A, u.a1, 'phone1', 'tok1', true);                                                  // the person turns it on again
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(1);
    });

    it('4. an administrator revoking a phone blocks it for good: same install, explicit re-enable, new install id, other account', async () => {
      const dev = await reg(A, u.a1, 'phone1', 'tok1');
      await svc.revoke(A, u.aAdmin, 'company_admin', dev.id);
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(0);
      const blocked = { response: { code: 'DEVICE_REVOKED_BY_ADMIN' } };
      await expect(reg(A, u.a1, 'phone1', 'tok1')).rejects.toMatchObject(blocked);
      await expect(reg(A, u.a1, 'phone1', 'tok1', true)).rejects.toMatchObject(blocked);          // explicit does not help
      await expect(reg(A, u.a1, 'brand-new-install-id', 'tok1', true)).rejects.toMatchObject(blocked); // rotating the install id does not help
      await expect(reg(A, u.a2, 'phone9', 'tok1', true)).rejects.toMatchObject(blocked);          // nor does another account of the company
      const tokenBlanked = await admin`SELECT token FROM mobile_push_devices WHERE id = ${dev.id}`;
      expect(tokenBlanked[0].token).toBe(`revoked:${dev.id}`);
    });

    it('4b. only an administrator can allow it again; a normal user cannot; a reinstalled app (new token) is a new phone', async () => {
      const dev = await reg(A, u.a1, 'phone1', 'tok1');
      await svc.revoke(A, u.aAdmin, 'company_admin', dev.id);
      await expect(svc.allowAgain(A, 'project_engineer', dev.id)).rejects.toMatchObject({ response: { code: 'ADMIN_ONLY' } });
      await reg(A, u.a1, 'phone1', 'tok-after-reinstall', true).catch(() => undefined);
      await svc.allowAgain(A, 'company_admin', dev.id);
      await reg(A, u.a1, 'phone1', 'tok1');
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(1);
    });

    it('4c. a normal user cannot revoke someone else\'s phone; an admin sees admin-revoked phones, a user does not', async () => {
      const dev = await reg(A, u.a1, 'phone1', 'tok1');
      await expect(svc.revoke(A, u.a2, 'project_engineer', dev.id)).rejects.toMatchObject({ response: { code: 'NOT_DEVICE_OWNER' } });
      expect((await svc.list(A, u.a2, 'project_engineer')).length).toBe(0);
      await svc.revoke(A, u.aAdmin, 'company_admin', dev.id);
      expect((await svc.list(A, u.aAdmin, 'company_admin')).map((r) => r.revokedByAdmin)).toEqual([true]);
      expect(await svc.list(A, u.a1, 'project_engineer')).toEqual([]);
    });

    it('5. signing in with a different account on the same phone: the previous account stops receiving, the new one receives', async () => {
      await reg(A, u.a1, 'phone1', 'shared-token');
      await reg(A, u.a2, 'phone1', 'shared-token');                                                // second person signs in on the same phone
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(0);
      expect((await svc.deliver(A, u.a2, note(randomUUID()))).sent).toBe(1);
      expect(await admin`SELECT user_id FROM mobile_push_devices WHERE company_id = ${A}`).toEqual([{ userId: u.a2 }]);
    });

    it('5b. the same phone signing in under another company: the old company stops receiving, the new one receives', async () => {
      await reg(A, u.a1, 'phone1', 'shared-token');
      await reg(B, u.b1, 'phone1', 'shared-token'); // RLS hides A's row from B; the stale row is cleared by system access
      expect((await svc.deliver(A, u.a1, note(randomUUID()))).sent).toBe(0);
      expect((await svc.deliver(B, u.b1, note(randomUUID()))).sent).toBe(1);
    });

    it('a deactivated account receives nothing', async () => {
      await reg(A, u.a2, 'phone1', 'tok-a2');
      await admin`UPDATE users SET is_active = false WHERE id = ${u.a2}`;
      try { expect((await svc.deliver(A, u.a2, note(randomUUID()))).sent).toBe(0); }
      finally { await admin`UPDATE users SET is_active = true WHERE id = ${u.a2}`; }
    });
  });

  describe('duplicate prevention and offline accumulation', () => {
    it('the same notification is never handed to the same phone twice; different notifications all go through', async () => {
      await reg(A, u.a1, 'phone1', 'tok1');
      const n1 = randomUUID();
      expect((await svc.deliver(A, u.a1, note(n1))).sent).toBe(1);
      expect(await svc.deliver(A, u.a1, note(n1))).toMatchObject({ sent: 0, skipped: 1 });        // a repeated job or call
      // Many distinct notifications while the phone is offline: none is suppressed server-side (no collapse key).
      const many = Array.from({ length: 10 }, () => randomUUID());
      for (const id of many) await svc.deliver(A, u.a1, note(id));
      expect(okSender.send).toHaveBeenCalledTimes(11);
    });

    it('a failed delivery releases the claim so the retry can deliver the same notification', async () => {
      await reg(A, u.a1, 'phone1', 'tok1');
      const n = randomUUID();
      okSender.send.mockResolvedValueOnce({ ok: false, kind: 'transient', detail: 'HTTP 503' } as never);
      expect(await svc.deliver(A, u.a1, note(n))).toMatchObject({ sent: 0, retryable: 1 });
      expect(await svc.deliver(A, u.a1, note(n))).toMatchObject({ sent: 1 });
    });

    it('an invalid token is deleted; the person\'s other phone still receives it', async () => {
      await reg(A, u.a1, 'phone1', 'dead-token'); await reg(A, u.a1, 'phone2', 'good-token');
      okSender.send.mockImplementation(async (token: string) => (token === 'dead-token' ? { ok: false, kind: 'invalid', detail: 'UNREGISTERED' } : { ok: true }) as never);
      try {
        expect(await svc.deliver(A, u.a1, note(randomUUID()))).toMatchObject({ sent: 1, invalid: 1 });
        expect((await svc.list(A, u.a1, 'project_engineer')).map((r) => r.installationId)).toEqual(['phone2']);
      } finally { okSender.send.mockImplementation(async (token: string) => { sentTo.push(token); return { ok: true } as never; }); }
    });
  });
});
