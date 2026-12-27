import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingWatchersService } from '../site-drawing-watchers.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { DrawingChangeNotificationService } from './drawing-change-notification.service';
import { DrawingEventDispatchTrigger } from './drawing-event-dispatch-trigger.service';
import { DrawingOutboxSchemaMissingError, inspectDrawingOutboxSchema, resetDrawingOutboxSchemaCacheForTests } from '../../../database/drawing-outbox-schema';
import { recordDrawingChange, snapshotDrawing } from '../drawing-change-events';
import { HealthController } from '../../health/health.controller';
import { mobilePushOff, webPushOff } from '../../../test-utils/push-stubs';

// Migration 115 present / absent / partial, and the guarantee that the old direct-notification path is gone.
// Opt-in against a DISPOSABLE database (migrations <= 108 + 114 + 115): DRAWING_DB_TEST_URL=postgres://...
//
// Breaking the schema is done INSIDE a transaction that is always rolled back, so no other test sharing the
// database ever sees a missing table, column or index (DDL is transactional in PostgreSQL).
// REAL: Postgres. MOCKED: Bull/Redis queue (a fake that can be told to fail), WhatsApp transport (never reached).
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

class Rollback extends Error {}

d('Drawing notification outbox: migration 115 present, absent and partial (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID();
  const u = { actor: randomUUID(), a: randomUUID(), b: randomUUID(), gone: randomUUID(), mgmt: randomUUID(), late: randomUUID() };

  // A db facade over ONE connection. withTenant/withSystemBypass use savepoints, so a failing statement does not
  // abort the surrounding test transaction.
  const facade = (tx: postgres.TransactionSql) => ({
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      tx.savepoint(async (sp) => { await sp`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(sp as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      tx.savepoint(async (sp) => { await sp`SELECT set_config('app.system_bypass', 'true', true)`; return fn(sp as unknown as postgres.TransactionSql); }),
    paginate: () => ({ data: [], total: 0, page: 1, perPage: 20, totalPages: 1 }),
  });

  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? 1024, download: async (k: string) => { const b = objects.get(k); if (!b) throw new Error('missing'); return b; },
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async (k: string) => { objects.delete(k); }, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const whatsapp = { isConfigured: () => false, sendTemplateMessage: jest.fn() } as never;
  const config = { get: (k: string) => (k === 'app.frontendUrl' ? 'https://app.test' : undefined) } as never;
  const noQueue = { add: jest.fn(async () => undefined) } as never;
  const gateway = { emitToUser: jest.fn() } as never;

  interface Ctx { tx: postgres.TransactionSql; svc: SiteDrawingsService; dispatcher: DrawingChangeNotificationService; directCreate: jest.SpyInstance; flushRequests: Array<string | null | undefined>; projectId: string; register: (num: string, rev?: string) => Promise<unknown> }

  // Runs `fn` against a rolled-back transaction. `mutations` are DDL statements that break the schema first.
  const inTx = async (mutations: string[], fn: (c: Ctx) => Promise<void>, queue: unknown = null) => {
    resetDrawingOutboxSchemaCacheForTests();
    await sql.begin(async (tx) => {
      for (const m of mutations) await tx.unsafe(m);
      const db = facade(tx as unknown as postgres.TransactionSql);
      const notifications = new NotificationsService(db as never, gateway, whatsapp, noQueue, noQueue, webPushOff, mobilePushOff);
      const directCreate = jest.spyOn(notifications, 'create');
      const dispatcher = new DrawingChangeNotificationService(db as never, notifications, whatsapp, config, noQueue);
      const flushRequests: Array<string | null | undefined> = [];
      const trigger = queue ? new DrawingEventDispatchTrigger(queue as never) : ({ afterCommit: async (_c: string, b?: string | null) => { flushRequests.push(b); } } as never);
      const svc = new SiteDrawingsService(db as never, storage, {} as never, {} as never, trigger);
      const projectId = randomUUID();
      await tx`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Tower', ${u.actor})`;
      for (const m of [u.actor, u.a, u.b, u.gone]) await tx`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectId}, ${m}, ${companyId}, 'viewer')`;
      const register = async (num: string, rev = '00') => {
        const storageKey = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
        objects.set(storageKey, Buffer.from(`${num}@${rev}@${randomUUID()}`));
        return svc.registerDrawing(companyId, projectId, u.actor, { drawingNumber: num, drawingTitle: 'GA', revisionNumber: rev, workflowStatus: 'UNDER_REVIEW', storageKey } as never);
      };
      await fn({ tx: tx as unknown as postgres.TransactionSql, svc, dispatcher, directCreate, flushRequests, projectId, register });
      throw new Rollback();
    }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
  };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    for (const [k, id] of Object.entries(u)) {
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active)
        VALUES (${id}, ${companyId}, ${`${k}-${id}@t.co`}, ${k}, 'User', ${k === 'mgmt' ? 'general_manager' : 'project_engineer'}, ${k !== 'gone'})`;
    }
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  describe('migration 115 present', () => {
    it('the schema check passes and the readiness report says the outbox is healthy', async () => {
      expect(await inspectDrawingOutboxSchema(sql)).toEqual({ ok: true, missing: [] });
      const db = { ping: async () => true, withSystemBypass: (fn: (s: postgres.Sql) => Promise<unknown>) => fn(sql) };
      const health = new HealthController(db as never, { checkConnectivity: async () => true } as never, { client: { ping: async () => 'PONG' } } as never);
      const ready = await health.ready();
      expect(ready.services.notificationOutbox).toBe('ok');
    });

    it('a registered drawing writes its event and recipient snapshot; NOTHING is notified directly; the worker then notifies each active member exactly once', async () => {
      await inTx([], async (c) => {
        await c.register('OUT-1');
        const [event] = await c.tx`SELECT id FROM drawing_change_events WHERE project_id = ${c.projectId}`;
        expect(event).toBeTruthy();
        const snap = await c.tx`SELECT user_id, in_app_status FROM drawing_change_event_recipients WHERE event_id = ${event.id}`;
        expect(snap.map((r) => r.userId).sort()).toEqual([u.actor, u.a, u.b, u.gone].sort());
        expect(snap.find((r) => r.userId === u.gone)?.inAppStatus).toBe('skipped_inactive_user');
        expect(c.directCreate).not.toHaveBeenCalled(); // no legacy direct notification at registration time
        expect((await c.tx`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${c.projectId}`)[0].n).toBe(0);
        expect(c.flushRequests).toHaveLength(1);

        await c.dispatcher.processPending(companyId, {});
        await c.dispatcher.processPending(companyId, {}); // a second pass (retry) must add nothing
        const rows = await c.tx`SELECT user_id FROM notifications WHERE project_id = ${c.projectId}`;
        expect(rows.map((r) => r.userId).sort()).toEqual([u.actor, u.a, u.b].sort()); // actor included, inactive excluded, mgmt/non-member absent
      });
    });
  });

  describe('migration 115 absent', () => {
    const REMOVE_OUTBOX = ['ALTER TABLE drawing_change_event_recipients RENAME TO drawing_change_event_recipients_x', 'ALTER TABLE drawing_change_events RENAME TO drawing_change_events_x'];

    it('the schema check names exactly what is missing', async () => {
      await inTx(REMOVE_OUTBOX, async (c) => {
        const report = await inspectDrawingOutboxSchema(c.tx);
        expect(report.ok).toBe(false);
        expect(report.missing).toEqual(expect.arrayContaining(['table drawing_change_events', 'table drawing_change_event_recipients']));
      });
    });

    it('a drawing change that must be announced is REFUSED with an actionable error, stores nothing, and never falls back to a direct notification', async () => {
      await inTx(REMOVE_OUTBOX, async (c) => {
        const before = (await c.tx`SELECT count(*)::int AS n FROM site_drawings WHERE project_id = ${c.projectId}`)[0].n;
        let error: unknown;
        try { await c.register('OUT-ABSENT'); } catch (e) { error = e; }
        expect(error).toBeInstanceOf(DrawingOutboxSchemaMissingError);
        expect((error as DrawingOutboxSchemaMissingError).getResponse()).toMatchObject({ code: 'DRAWING_OUTBOX_SCHEMA_MISSING' });
        expect(String((error as Error & { getResponse(): { message: string } }).getResponse().message)).toMatch(/migration 115.*apply migrations 114 and 115/s);
        // the savepoint inside registerDrawing rolled back: no drawing, no revision, no notification, no trigger
        expect((await c.tx`SELECT count(*)::int AS n FROM site_drawings WHERE project_id = ${c.projectId}`)[0].n).toBe(before);
        expect((await c.tx`SELECT count(*)::int AS n FROM site_drawing_revisions WHERE project_id = ${c.projectId}`)[0].n).toBe(0);
        expect(c.directCreate).not.toHaveBeenCalled();
        expect(c.flushRequests).toHaveLength(0);
      });
    });

    it('the readiness report is NOT healthy and lists the missing objects; the sweeper stays quiet instead of failing', async () => {
      await inTx(REMOVE_OUTBOX, async (c) => {
        const db = { ping: async () => true, withSystemBypass: (fn: (s: postgres.TransactionSql) => Promise<unknown>) => fn(c.tx) };
        const health = new HealthController(db as never, { checkConnectivity: async () => true } as never, { client: { ping: async () => 'PONG' } } as never);
        const ready = await health.ready();
        expect(ready.status).toBe('degraded');
        expect(ready.services.notificationOutbox).toBe('error');
        expect((ready as unknown as { notificationOutboxMissing: string[] }).notificationOutboxMissing).toContain('table drawing_change_events');
        await expect(c.dispatcher.sweepAll()).resolves.toEqual({ companies: 0 });
      });
    });

    it('the old direct-notification methods no longer exist on the service', async () => {
      await inTx([], async (c) => {
        const svc = c.svc as unknown as Record<string, unknown>;
        expect(svc.notifyProjectMembers).toBeUndefined();
        expect(svc.notifyDrawingWatchers).toBeUndefined();
        // The operational one-person message (import job status) lives on SiteDrawingWatchersService.
        expect(svc.notifyUser).toBeUndefined();
        expect(typeof SiteDrawingWatchersService.prototype.notifyUser).toBe('function');
      });
    });
  });

  describe('migration 115 partial / incomplete', () => {
    it('a missing column is detected, named, and refuses the change', async () => {
      await inTx(['ALTER TABLE drawing_change_event_recipients RENAME COLUMN snapshot_at TO snapshot_at_x'], async (c) => {
        expect((await inspectDrawingOutboxSchema(c.tx)).missing).toContain('column drawing_change_event_recipients.snapshot_at');
        await expect(c.register('OUT-PARTIAL')).rejects.toBeInstanceOf(DrawingOutboxSchemaMissingError);
        expect(c.directCreate).not.toHaveBeenCalled();
      });
    });

    it('a missing idempotency index is detected (it protects against duplicate notifications)', async () => {
      await inTx(['DROP INDEX uq_notifications_user_event', 'DROP INDEX uq_notification_whatsapp_dispatch_key'], async (c) => {
        const { missing } = await inspectDrawingOutboxSchema(c.tx);
        expect(missing.some((m) => m.includes('notifications(event_id, user_id)'))).toBe(true);
        expect(missing.some((m) => m.includes('notification_whatsapp_deliveries(dispatch_key)'))).toBe(true);
      });
    });

    it('row-level security that is not forced on a new table is detected', async () => {
      await inTx(['ALTER TABLE drawing_change_events NO FORCE ROW LEVEL SECURITY'], async (c) => {
        expect((await inspectDrawingOutboxSchema(c.tx)).missing).toContain('row-level security (enabled and forced) on drawing_change_events');
      });
    });

    it('an event-type check that predates the historical-revision event is detected', async () => {
      await inTx([
        'ALTER TABLE drawing_change_events DROP CONSTRAINT IF EXISTS drawing_change_events_event_type_check',
        "ALTER TABLE drawing_change_events ADD CONSTRAINT drawing_change_events_event_type_check CHECK (event_type IN ('drawing_created','revision_changed','workflow_status_changed','classification_changed'))",
      ], async (c) => {
        expect((await inspectDrawingOutboxSchema(c.tx)).missing.some((m) => m.includes('historical_revision_added'))).toBe(true);
      });
    });
  });

  describe('transaction rollback, retry and no duplicates', () => {
    it('a failed transaction leaves no event, no recipient and no notification; the retry creates exactly one set; an identical repeat creates none', async () => {
      await inTx([], async (c) => {
        const drawingId = randomUUID();
        const attempt = async (fail: boolean) => {
          const db = facade(c.tx);
          await db.withTenant(companyId, async (tx) => {
            await tx`INSERT INTO site_drawings (id, company_id, project_id, drawing_number, drawing_title, source_provider, source_file_id, current_workflow_status)
              VALUES (${drawingId}, ${companyId}, ${c.projectId}, 'RB-1', 'GA', 'internal', ${'f-' + drawingId}, 'UNDER_REVIEW')
              ON CONFLICT DO NOTHING`;
            await recordDrawingChange(tx, null, await snapshotDrawing(tx, drawingId), { companyId, actorUserId: u.actor });
            if (fail) throw new Error('simulated failure after the event was written');
          });
        };
        await expect(attempt(true)).rejects.toThrow('simulated failure');
        expect((await c.tx`SELECT count(*)::int AS n FROM drawing_change_events WHERE project_id = ${c.projectId}`)[0].n).toBe(0);
        expect((await c.tx`SELECT count(*)::int AS n FROM drawing_change_event_recipients WHERE project_id = ${c.projectId}`)[0].n).toBe(0);
        await attempt(false);
        expect((await c.tx`SELECT count(*)::int AS n FROM drawing_change_events WHERE project_id = ${c.projectId}`)[0].n).toBe(1);
        await c.dispatcher.processPending(companyId, {});
        await c.dispatcher.processPending(companyId, {});
        expect((await c.tx`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${c.projectId}`)[0].n).toBe(3); // actor, a, b
      });
    });
  });

  describe('Redis / queue unavailable while the outbox stays durable', () => {
    it('the commit trigger swallows a queue failure; the events stay pending and the sweeper delivers them later, once', async () => {
      const deadQueue = { add: jest.fn(async () => { throw new Error('ECONNREFUSED redis'); }) };
      await inTx([], async (c) => {
        await c.register('REDIS-1'); // trigger.afterCommit -> queue.add rejects; must not throw or lose anything
        expect(deadQueue.add).toHaveBeenCalledTimes(1);
        const [event] = await c.tx`SELECT id, status FROM drawing_change_events WHERE project_id = ${c.projectId}`;
        expect(event.status).toBe('pending');
        expect((await c.tx`SELECT count(*)::int AS n FROM drawing_change_event_recipients WHERE event_id = ${event.id}`)[0].n).toBe(4);
        // too fresh for the sweeper (quiet period), so nothing yet
        await c.dispatcher.sweepAll();
        expect((await c.tx`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${c.projectId}`)[0].n).toBe(0);
        // time passes; Redis is still down; the sweeper (no queue needed) delivers
        await c.tx`UPDATE drawing_change_events SET occurred_at = now() - interval '10 minutes' WHERE id = ${event.id}`;
        await c.dispatcher.sweepAll();
        await c.dispatcher.sweepAll();
        expect((await c.tx`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${c.projectId}`)[0].n).toBe(3);
        expect((await c.tx`SELECT status FROM drawing_change_events WHERE id = ${event.id}`)[0].status).toBe('processed');
      }, deadQueue);
    });
  });

  describe('recipient snapshot is immutable', () => {
    it('a member added after the event does not receive it; a member removed after the event still does (snapshot); management non-members never do', async () => {
      await inTx([], async (c) => {
        await c.register('SNAP-1');
        await c.tx`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${c.projectId}, ${u.late}, ${companyId}, 'viewer')`;
        await c.tx`DELETE FROM project_members WHERE project_id = ${c.projectId} AND user_id = ${u.b}`;
        await c.dispatcher.processPending(companyId, {});
        const got = (await c.tx`SELECT user_id FROM notifications WHERE project_id = ${c.projectId}`).map((r) => r.userId);
        expect(got).toContain(u.b);
        expect(got).not.toContain(u.late);
        expect(got).not.toContain(u.mgmt);
      });
    });
  });
});
