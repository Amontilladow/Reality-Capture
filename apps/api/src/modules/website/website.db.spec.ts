import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { DemoRequestsService } from './demo-requests.service';
import { StatusService } from './status.service';
import { StatusProbeService } from './status-probe.service';
import type { DemoRequestDto } from './dto/demo-request.dto';
import { mobilePushOff, webPushOff } from '../../test-utils/push-stubs';

// Website upgrade (migration 140), against a real database: the public demo form stores a request and tells the
// Platform Owner in the app only; the status page reads probe history and incidents; tenant sessions can neither
// read nor write the new platform-level tables.
//
// Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://... (owner, for seeding). The services run as
// the RLS-subject app_user when DRAWING_DB_TEST_APP_URL or REQ_PG_URL points at the same database.
const URL = process.env.DRAWING_DB_TEST_URL;
const APP_URL = process.env.DRAWING_DB_TEST_APP_URL ?? process.env.REQ_PG_URL ?? URL;
const d = URL ? describe : describe.skip;

d('Website status page and demo requests (real database)', () => {
  let admin: postgres.Sql;
  let app: postgres.Sql;
  const company = randomUUID();
  const owner = randomUUID();
  const other = randomUUID();
  const ownerEmail = `owner-${owner}@m4os.test`;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      app.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      app.begin(async (tx) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const queue = { add: async () => undefined } as never;
  const channelDispatch = jest.fn();

  beforeAll(async () => {
    admin = postgres(URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    app = postgres(APP_URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await admin`INSERT INTO companies (id, name, slug) VALUES (${company}, ${'web-' + company}, ${'web-' + company})`;
    await admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, email_verified)
                VALUES (${owner}, ${company}, ${ownerEmail}, 'Owner', 'T', 'super_admin', true),
                       (${other}, ${company}, ${other + '@m4os.test'}, 'Other', 'T', 'civil_engineer', true)`;
    await admin`DELETE FROM status_checks`;
    await admin`DELETE FROM status_incidents`;
  });

  afterAll(async () => {
    await admin`DELETE FROM notifications WHERE company_id = ${company}`;
    await admin`DELETE FROM demo_requests WHERE email = 'sara@example.com'`;
    await admin`DELETE FROM status_checks`;
    await admin`DELETE FROM status_incidents`;
    await admin`DELETE FROM users WHERE company_id = ${company}`;
    await admin`DELETE FROM companies WHERE id = ${company}`;
    await admin.end();
    await app.end();
  });

  it('stores a demo request and notifies only the verified Platform Owner, in the app, with no email dispatched', async () => {
    const notifications = new NotificationsService(db, { emitToUser: () => undefined } as never, { isConfigured: () => false } as never, queue, queue, webPushOff, mobilePushOff);
    (notifications as unknown as { dispatchChannels: jest.Mock }).dispatchChannels = channelDispatch;
    const svc = new DemoRequestsService(db, { ownerEmails: [ownerEmail], ownerCompanyIds: [company] } as never, notifications);
    const dto = { name: 'Sara Ahmed', email: 'Sara@Example.com', company: 'Gulf Builders', interests: ['bim', 'api'], companySize: '51-200', elapsedMs: 9000 } as DemoRequestDto;
    const { id } = await svc.create(dto);

    const [row] = await admin`SELECT email, interests, status FROM demo_requests WHERE id = ${id}`;
    expect(row).toEqual({ email: 'sara@example.com', interests: ['bim', 'api'], status: 'new' });
    const notes = await admin`SELECT user_id, type, resource_type, resource_id, title FROM notifications WHERE company_id = ${company}`;
    expect(notes).toEqual([{ userId: owner, type: 'demo_request', resourceType: 'demo_request', resourceId: id, title: 'Demo request: Sara Ahmed (Gulf Builders)' }]);
    expect(channelDispatch).not.toHaveBeenCalled();

    const updated = await svc.update(id, { status: 'contacted', ownerNotes: 'Call booked Sunday' }, owner);
    expect(updated).toMatchObject({ status: 'contacted', ownerNotes: 'Call booked Sunday' });
    expect((await svc.list()).some((r) => r.id === id)).toBe(true);
  });

  it('keeps the new tables out of reach of tenant sessions', async () => {
    const seen = await app.begin(async (tx) => {
      await tx`SELECT set_config('app.current_company_id', ${company}, true)`;
      return tx`SELECT count(*)::int AS n FROM demo_requests`;
    });
    expect(seen[0].n).toBe(0);
    await expect(app.begin(async (tx) => {
      await tx`SELECT set_config('app.current_company_id', ${company}, true)`;
      await tx`INSERT INTO status_incidents (title, impact, status) VALUES ('x', 'minor', 'investigating')`;
    })).rejects.toThrow();
  });

  it('records one probe round per slot and builds the status summary with uptime and incidents', async () => {
    const probe = new StatusProbeService(db, {} as never, { get: () => undefined } as never, {} as never);
    const round = [
      { component: 'website' as const, ok: true, latencyMs: 120 }, { component: 'api' as const, ok: true, latencyMs: null },
      { component: 'database' as const, ok: true, latencyMs: 3 }, { component: 'storage' as const, ok: false, latencyMs: 8000 },
      { component: 'jobs' as const, ok: true, latencyMs: 2 },
    ];
    expect(await probe.record(round)).toBe(true);
    expect(await probe.record(round)).toBe(false); // same slot: nothing written twice
    await admin`INSERT INTO status_checks (component, ok, checked_at) VALUES ('storage', false, NOW() - INTERVAL '5 minutes')`;

    const status = new StatusService(db);
    const incident = await status.createIncident({ title: 'Slow drawing uploads', impact: 'minor', components: ['storage'], message: 'Looking into slow uploads.' }, owner);
    expect(incident).toMatchObject({ status: 'investigating', components: ['storage'], updates: [{ status: 'investigating', message: 'Looking into slow uploads.' }] });

    const summary = await status.summary();
    const byKey = Object.fromEntries(summary.components.map((c) => [c.key, c]));
    expect(byKey.database.state).toBe('operational');
    expect(byKey.storage.state).toBe('partial_outage'); // two failures in a row, and the open incident
    expect(byKey.ai.state).toBe('unknown'); // never probed here
    expect(summary.overall).toBe('partial_outage');
    expect(summary.activeIncidents.map((i) => i.title)).toEqual(['Slow drawing uploads']);
    const today = byKey.database.days[byKey.database.days.length - 1];
    expect(today.uptime).toBe(1);
    expect(byKey.storage.days[byKey.storage.days.length - 1].level).toBe('critical');
    expect(byKey.database.days).toHaveLength(90);

    const resolved = await status.addUpdate(incident.id, { status: 'resolved', message: 'Uploads are back to normal.' }, owner);
    expect(resolved.resolvedAt).not.toBeNull();
    status.invalidate();
    const after = await status.summary();
    expect(after.activeIncidents).toEqual([]);
    expect(after.pastIncidents.map((i) => i.title)).toEqual(['Slow drawing uploads']);
    await status.deleteIncident(incident.id);
  });
});
