import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from '../site-drawings.service';
import { resolveIncomingRevision } from '../drawing-identity';
import { recordDrawingChange, snapshotDrawing } from '../drawing-change-events';
import { NotificationsService } from '../../notifications/notifications.service';
import { DrawingChangeNotificationService } from './drawing-change-notification.service';
import { NotificationWhatsAppProcessor } from '../../notifications/processors/notification-whatsapp.processor';
import { WhatsAppConsentService } from '../../notifications/whatsapp-consent.service';
import { RevisionConflictsService } from '../revision-conflicts/revision-conflicts.service';
import { WhatsAppSendError } from '../../whatsapp/whatsapp.service';
import { ProjectAccessService } from '../../../common/authorization/project-access.service';
import { mobilePushOff, webPushOff } from '../../../test-utils/push-stubs';

// Real-database acceptance tests for project drawing-change notifications.
// Opt-in against a DISPOSABLE database that has migrations <= 108 + 114 + 115 applied:
//   DRAWING_DB_TEST_URL=postgres://postgres@127.0.0.1:55432/eos
//
// WHAT IS REAL: Postgres (recipient resolution, outbox, in-app rows, consent, delivery rows, idempotency, the
// WhatsApp sender's claim/retry/permanent-failure logic). WHAT IS MOCKED: the HTTP call to Meta's Cloud API
// (`sendTemplateMessage`) and Bull/Redis (an in-memory queue that, like Bull, ignores a repeated jobId).
// A passing test here is NOT evidence that a real WhatsApp message was delivered.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Drawing change notifications (real database; WhatsApp transport mocked)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID();
  const ids = {
    actor: randomUUID(), a: randomUUID(), b: randomUUID(), c: randomUUID(), susp: randomUUID(), chair: randomUUID(),
    mgmt: randomUUID(), other: randomUUID(), removed: randomUUID(),
  };
  const phones = { a: '+971501110001', chair: '+971501110002', c: '+971501110003' };

  const dbImpl = {
    withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx: postgres.TransactionSql) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx: postgres.TransactionSql) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    paginate: (rows: Array<{ fullCount?: string | number }>, page: number, perPage: number) => {
      const total = Number(rows[0]?.fullCount ?? 0);
      return { data: rows, page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) };
    },
  };
  const db = dbImpl as never;
  const tdb = dbImpl;

  // ── Fakes for the two things that are not Postgres ─────────────────────
  const whatsappJobs: Array<{ jobId: string; data: { companyId: string; deliveryId: string } }> = [];
  const whatsappQueue = {
    add: async (_name: string, data: { companyId: string; deliveryId: string }, opts?: { jobId?: string }) => {
      if (opts?.jobId && whatsappJobs.some((j) => j.jobId === opts.jobId)) return; // Bull ignores a repeated jobId
      whatsappJobs.push({ jobId: opts?.jobId ?? randomUUID(), data });
    },
  };
  let waConfigured = true;
  const sendTemplateMessage = jest.fn(async () => ({ messageId: `wamid.${randomUUID()}` }));
  const whatsapp = { isConfigured: () => waConfigured, sendTemplateMessage } as never;
  const config = { get: (k: string) => (k === 'app.frontendUrl' ? 'https://app.test' : undefined) } as never;
  const gateway = { emitToUser: jest.fn() } as never;
  const emailQueue = { add: jest.fn(async () => undefined) } as never;

  const notifications = new NotificationsService(db, gateway, whatsapp, emailQueue, whatsappQueue as never, webPushOff, mobilePushOff);
  const dispatcher = new DrawingChangeNotificationService(db, notifications, whatsapp, config, whatsappQueue as never);
  const waProcessor = new NotificationWhatsAppProcessor(db, whatsapp, config);
  const consent = new WhatsAppConsentService(db);
  const triggerCalls: Array<string | null | undefined> = [];
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? 1024, download: async (k: string) => { const b = objects.get(k); if (!b) throw new Error('missing'); return b; },
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async (k: string) => { objects.delete(k); }, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const service = new SiteDrawingsService(db, storage, {} as never, notifications, {} as never, { afterCommit: async (_c: string, b?: string | null) => { triggerCalls.push(b); } } as never);

  // ── Fixture helpers ──────────────────────────────────────────────────────
  const flush = (batchId?: string) => dispatcher.processPending(companyId, batchId ? { batchId } : {});
  const sendQueued = async () => { for (const j of whatsappJobs.splice(0)) await waProcessor.handleDeliver({ data: j.data } as never).catch((e) => { if (process.env.DBG) console.log("SEND ERR", e); }); };
  const newProject = async (members: string[] = [ids.actor, ids.a, ids.b, ids.c, ids.susp, ids.chair]) => {
    const id = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${id}, ${companyId}, ${'Tower ' + id.slice(0, 4)}, ${ids.actor})`;
    for (const u of members) await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${id}, ${u}, ${companyId}, 'viewer')`;
    return id;
  };
  const register = async (projectId: string, num: string, rev = '00') => {
    const storageKey = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
    objects.set(storageKey, Buffer.from(`${num}@${rev}@${randomUUID()}`));
    return service.registerDrawing(companyId, projectId, ids.actor, { drawingNumber: num, drawingTitle: 'General Arrangement', revisionNumber: rev, workflowStatus: 'UNDER_REVIEW', storageKey } as never);
  };
  const events = (p: string, type?: string) => sql`SELECT * FROM drawing_change_events WHERE project_id = ${p} AND (${type ?? null}::text IS NULL OR event_type = ${type ?? null}) ORDER BY occurred_at, id`;
  const inApp = (userId: string, p: string, type?: string) => sql`
    SELECT n.* FROM notifications n JOIN drawing_change_events e ON e.id = n.event_id
    WHERE n.user_id = ${userId} AND n.project_id = ${p} AND (${type ?? null}::text IS NULL OR e.event_type = ${type ?? null})`;
  const recipient = async (eventId: string, userId: string) => (await sql`SELECT * FROM drawing_change_event_recipients WHERE event_id = ${eventId} AND user_id = ${userId}`)[0];
  const deliveries = (p: string) => sql`SELECT * FROM notification_whatsapp_deliveries WHERE project_id = ${p} ORDER BY created_at`;
  // Drain the setup events (drawing_created) and discard their WhatsApp rows/jobs so each test starts from a clean slate.
  const clear = async (p: string) => { await flush(); whatsappJobs.length = 0; await sql`DELETE FROM notification_whatsapp_deliveries WHERE project_id = ${p}`; sendTemplateMessage.mockClear(); };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 20, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    const roles: Record<string, string> = { actor: 'project_manager', a: 'site_engineer_placeholder', b: 'project_engineer', c: 'project_engineer', susp: 'project_engineer', chair: 'chairman', mgmt: 'general_manager', other: 'project_engineer', removed: 'project_engineer' };
    for (const [k, id] of Object.entries(ids)) {
      const role = roles[k] === 'site_engineer_placeholder' ? 'project_engineer' : roles[k];
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active, phone)
        VALUES (${id}, ${companyId}, ${`${k}-${id}@t.co`}, ${k}, 'User', ${role}, ${k !== 'susp'}, ${k === 'b' ? '0501110009' : null})`;
    }
    await consent.set(companyId, ids.a, { optIn: true, phone: phones.a });
    await consent.set(companyId, ids.chair, { optIn: true, phone: phones.chair });
    await consent.set(companyId, ids.c, { optIn: true, phone: phones.c });
    await consent.set(companyId, ids.c, { optIn: false }); // c opted in once, then opted out
    // b has a phone number on the profile but never gave consent.
  });
  afterAll(async () => {
    try {
      const uid = Object.values(ids);
      await sql`DELETE FROM notification_whatsapp_deliveries WHERE company_id = ${companyId}`;
      await sql`DELETE FROM notifications WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawing_revision_conflicts WHERE company_id = ${companyId}`;
      await sql`DELETE FROM drawing_change_events WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM user_whatsapp_consent_log WHERE company_id = ${companyId}`;
      await sql`DELETE FROM user_whatsapp_consent WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE id = ANY(${uid})`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });
  beforeEach(() => { sendTemplateMessage.mockClear(); waConfigured = true; });

  const ACTIVE_MEMBERS = () => [ids.actor, ids.a, ids.b, ids.c, ids.chair];

  // ═══════════════════════════════════════════════════════════════════════
  describe('events and recipients (scenarios 1 to 8)', () => {
    it('1. a Rev 01 added to a drawing: ONE logical event, every ACTIVE member notified in-app, eligible WhatsApp recipients messaged', async () => {
      const p = await newProject();
      const drawing = await register(p, 'ARC-100', '00');
      await clear(p);
      await service.addRevision(companyId, p, drawing.id, ids.actor, { revisionNumber: '01', workflowStatus: 'UNDER_REVIEW', storageKey: (() => { const k = `${companyId}/documents/${p}/${randomUUID()}.pdf`; objects.set(k, Buffer.from('rev01 bytes ' + randomUUID())); return k; })() } as never);
      const ev = await events(p, 'revision_changed');
      expect(ev).toHaveLength(1);
      expect([ev[0].fromRevision, ev[0].toRevision]).toEqual(['00', '01']);
      await flush();
      for (const u of ACTIVE_MEMBERS()) expect(await inApp(u, p, 'revision_changed')).toHaveLength(1);
      expect(await inApp(ids.susp, p)).toHaveLength(0);
      // WhatsApp: only a and chair opted in (b never consented, c opted out).
      expect(whatsappJobs).toHaveLength(2);
      await sendQueued();
      expect(sendTemplateMessage).toHaveBeenCalledTimes(2);
      const sentTo = sendTemplateMessage.mock.calls.map((c) => (c as unknown as string[])[0]).sort();
      expect(sentTo).toEqual(['971501110001', '971501110002']);
      const body = (sendTemplateMessage.mock.calls[0] as unknown as string[])[2];
      expect(body).toContain('ARC-100');
      expect(body).toContain('https://app.test/projects/'); // secure application deep link
      expect(body).not.toMatch(/signed|X-Amz|storage/i);  // never a file URL
      const rows = await deliveries(p);
      if (process.env.DBG) console.log(JSON.stringify(rows.map((r) => [r.status, r.providerMessageId, r.lastError])));
      expect(rows.every((r) => r.status === 'sent' && r.providerMessageId?.startsWith('wamid.'))).toBe(true);
    });

    it('2. Under Review -> Approved: all active members notified; previous and new status recorded', async () => {
      const p = await newProject();
      const dr = await register(p, 'ARC-200');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      const [ev] = await events(p, 'workflow_status_changed');
      expect([ev.fromStatus, ev.toStatus]).toEqual(['UNDER_REVIEW', 'APPROVED']);
      await flush();
      for (const u of ACTIVE_MEMBERS()) {
        const [n] = await inApp(u, p, 'workflow_status_changed');
        expect(n.title).toMatch(/Under review.*Approved|Under Review.*Approved/i);
      }
    });

    it('3. a status change to Rejected notifies all active members (high priority)', async () => {
      const p = await newProject();
      const dr = await register(p, 'ARC-300');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'REJECTED', ids.actor);
      await flush();
      for (const u of ACTIVE_MEMBERS()) {
        const rows = await inApp(u, p, 'workflow_status_changed');
        expect(rows).toHaveLength(1);
        expect(rows[0].priority).toBe('high');
      }
    });

    it('4. construction-relevant changes notify: "Approved for Construction" via the service, and a classification change via the event pipeline', async () => {
      const p = await newProject();
      const dr = await register(p, 'ARC-400');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED_FOR_CONSTRUCTION', ids.actor);
      // No application path changes document_classification today (documented gap), so this drives the real
      // pipeline directly: a real UPDATE inside a transaction, diffed by the same helper every path uses.
      await tdb.withTenant(companyId, async (tx: postgres.TransactionSql) => {
        const before = await snapshotDrawing(tx, dr.id);
        await tx`UPDATE site_drawing_revisions SET document_classification = 'FINAL' WHERE id = ${dr.currentRevision!.id}`;
        await recordDrawingChange(tx, before, await snapshotDrawing(tx, dr.id), { companyId, actorUserId: ids.actor });
      });
      expect(await events(p, 'workflow_status_changed')).toHaveLength(1);
      const [cls] = await events(p, 'classification_changed');
      expect([cls.fromClassification, cls.toClassification]).toEqual(['CONSTRUCTION', 'FINAL']);
      await flush();
      for (const u of ACTIVE_MEMBERS()) {
        expect(await inApp(u, p, 'workflow_status_changed')).toHaveLength(1);
        expect(await inApp(u, p, 'classification_changed')).toHaveLength(1);
      }
    });

    it('5. a company management user who is NOT on the project receives nothing because of their role', async () => {
      const p = await newProject();
      const dr = await register(p, 'ARC-500');
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      expect(await inApp(ids.mgmt, p)).toHaveLength(0);
      const [ev] = await events(p, 'workflow_status_changed');
      expect(await recipient(ev.id, ids.mgmt)).toBeUndefined(); // not even considered a recipient
    });

    it('6. a management user explicitly registered on the project is notified by project membership, like any member', async () => {
      const p = await newProject([...ACTIVE_MEMBERS(), ids.mgmt]);
      const dr = await register(p, 'ARC-600');
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      expect(await inApp(ids.mgmt, p, 'workflow_status_changed')).toHaveLength(1);
      const [mgmtRow] = await sql`SELECT whatsapp_status FROM drawing_change_event_recipients WHERE user_id = ${ids.mgmt} AND project_id = ${p} LIMIT 1`;
      expect(mgmtRow.whatsappStatus).toBe('skipped_no_consent'); // membership gives in-app, never WhatsApp consent
    });

    it('7. a user who belongs to another project only receives nothing', async () => {
      const p = await newProject();
      const q = await newProject([ids.other]);
      const dr = await register(p, 'ARC-700');
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      expect(await inApp(ids.other, p)).toHaveLength(0);
      expect(await inApp(ids.other, q)).toHaveLength(0);
    });

    it('8. a deactivated member receives nothing (reason recorded); a member REMOVED after the event keeps the notification from the recipient snapshot', async () => {
      const p = await newProject([...ACTIVE_MEMBERS(), ids.susp, ids.removed]);
      const dr = await register(p, 'ARC-800');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await sql`DELETE FROM project_members WHERE project_id = ${p} AND user_id = ${ids.removed}`; // removed before the worker runs
      await flush();
      const [ev] = await events(p, 'workflow_status_changed');
      expect(await inApp(ids.susp, p)).toHaveLength(0);
      expect((await recipient(ev.id, ids.susp)).inAppStatus).toBe('skipped_inactive_user');
      // The snapshot was taken when the change committed: removal afterwards does not make them silently disappear.
      expect(await inApp(ids.removed, p, 'workflow_status_changed')).toHaveLength(1);
      expect((await recipient(ev.id, ids.removed)).inAppStatus).toBe('created');
    });

    it('8b. a member ADDED after the event (before the worker runs) receives nothing for it, but does for the next change', async () => {
      const p = await newProject([ids.actor, ids.a]);
      const dr = await register(p, 'SNAP-1');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      const [ev] = await events(p, 'workflow_status_changed');
      expect((await sql`SELECT user_id FROM drawing_change_event_recipients WHERE event_id = ${ev.id}`).map((r) => r.userId).sort()).toEqual([ids.actor, ids.a].sort()); // snapshot exists BEFORE any worker ran
      await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${p}, ${ids.c}, ${companyId}, 'viewer')`; // joins after the event
      await flush();
      expect(await inApp(ids.c, p, 'workflow_status_changed')).toHaveLength(0);
      expect(await recipient(ev.id, ids.c)).toBeUndefined();
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'REJECTED', ids.actor);
      await flush();
      expect(await inApp(ids.c, p, 'workflow_status_changed')).toHaveLength(1); // only the later event
    });

    it('8c. a valid HISTORICAL revision addition is a real change: event, in-app notification, current revision untouched', async () => {
      const p = await newProject();
      await register(p, 'HIST-1', '05');
      await clear(p);
      await tdb.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, {
        companyId, projectId: p, origin: 'manual', drawingNumber: 'HIST-1', drawingTitle: 'General Arrangement', revisionNumber: '02', workflowStatus: 'UNDER_REVIEW',
        sourceProvider: 'internal', extractionStatus: 'MANUAL', contentHash: randomUUID(), fileSizeBytes: 5, uploadedBy: ids.actor,
      } as never));
      const ev = await events(p, 'historical_revision_added');
      expect(ev).toHaveLength(1);
      expect(ev[0].toRevision).toBe('02');
      await flush();
      for (const u of ACTIVE_MEMBERS()) expect((await inApp(u, p, 'historical_revision_added'))[0].title).toMatch(/earlier revision 02/);
      expect((await sql`SELECT r.revision_number FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id WHERE d.project_id = ${p}`)[0].revisionNumber).toBe('05');
    });

    it('a per-drawing mute silences only email/push: the in-app notification AND the opted-in WhatsApp message still arrive', async () => {
      const p = await newProject([ids.actor, ids.a]);
      const dr = await register(p, 'MUTE-1');
      await clear(p);
      await sql`INSERT INTO site_drawing_notification_mutes (company_id, project_id, drawing_id, user_id) VALUES (${companyId}, ${p}, ${dr.id}, ${ids.a})`;
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      expect(await inApp(ids.a, p, 'workflow_status_changed')).toHaveLength(1);
      expect((await deliveries(p)).filter((x) => x.userId === ids.a)).toHaveLength(1);
    });

    it('a conflict accepted by an authorised reviewer becomes a committed revision AND notifies; the pending conflict itself notifies nobody', async () => {
      const p = await newProject();
      const batch = randomUUID();
      const conflicts = new RevisionConflictsService(db);
      await tdb.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, {
        companyId, projectId: p, origin: 'import', drawingNumber: 'CONF-1', drawingTitle: 'GA', revisionNumber: '03', workflowStatus: 'UNDER_REVIEW',
        sourceProvider: 'aconex', extractionStatus: 'CONFIRMED', contentHash: 'aaa', fileSizeBytes: 10, storageKey: `${companyId}/k1.pdf`, importBatchId: undefined,
      } as never));
      await clear(p);
      const res = await tdb.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, {
        companyId, projectId: p, origin: 'import', drawingNumber: 'CONF-1', drawingTitle: 'GA', revisionNumber: '03', workflowStatus: 'UNDER_REVIEW',
        sourceProvider: 'bim360', extractionStatus: 'CONFIRMED', contentHash: 'bbb', fileSizeBytes: 11, storageKey: `${companyId}/k2.pdf`, batchId: batch,
      } as never));
      expect(res.outcome).toBe('conflict');
      expect(await events(p, 'revision_changed')).toHaveLength(0); // the pending conflict announced nothing
      expect(await events(p, 'historical_revision_added')).toHaveLength(0);
      await conflicts.resolve(companyId, p, res.conflictId!, ids.actor, { action: 'ACCEPT_AS_REVISION', note: 'Reissued by contractor', revisionNumber: '04' });
      const accepted = (await events(p, 'revision_changed')).filter((e) => e.toRevision === '04');
      expect(accepted).toHaveLength(1);
      await flush();
      for (const u of ACTIVE_MEMBERS()) expect((await inApp(u, p, 'revision_changed')).some((n) => /04/.test(n.title as string))).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  describe('WhatsApp eligibility (scenarios 9, 10, 20)', () => {
    it('9. a member with a phone number but no opt-in: in-app created, WhatsApp skipped with a clear reason, nothing queued', async () => {
      const p = await newProject();
      const dr = await register(p, 'WA-900');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const [ev] = await events(p, 'workflow_status_changed');
      expect(await inApp(ids.b, p, 'workflow_status_changed')).toHaveLength(1);
      const r = await recipient(ev.id, ids.b);
      expect(r.whatsappStatus).toBe('skipped_no_consent');
      expect(r.whatsappDeliveryId).toBeNull();
      expect((await deliveries(p)).some((x) => x.userId === ids.b)).toBe(false);
    });

    it('10. a member who opted OUT: no WhatsApp, in-app continues; a message queued before the opt-out is not sent', async () => {
      const p = await newProject();
      const dr = await register(p, 'WA-1000');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const [ev] = await events(p, 'workflow_status_changed');
      expect((await recipient(ev.id, ids.c)).whatsappStatus).toBe('skipped_opted_out');
      expect(await inApp(ids.c, p, 'workflow_status_changed')).toHaveLength(1);
      // 'a' IS queued; now 'a' opts out before the worker sends: immediate effect.
      expect(whatsappJobs.some((j) => j.data.deliveryId)).toBe(true);
      await consent.set(companyId, ids.a, { optIn: false });
      await sendQueued();
      const sentTo = sendTemplateMessage.mock.calls.map((c) => (c as unknown as string[])[0]);
      expect(sentTo).not.toContain('971501110001');
      const aRow = (await deliveries(p)).find((x) => x.userId === ids.a)!;
      expect(aRow.status).toBe('skipped_no_consent');
      await consent.set(companyId, ids.a, { optIn: true, phone: phones.a }); // restore
    });

    it('20. changing consent is respected on the next event; a number without a country code is refused', async () => {
      await expect(consent.set(companyId, ids.b, { optIn: true, phone: '050 111 0009' })).rejects.toThrow(/country code/i);
      expect((await consent.get(companyId, ids.b)).optedIn).toBe(false); // still no consent

      const p = await newProject();
      const dr = await register(p, 'WA-2000');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const [e1] = await events(p, 'workflow_status_changed');
      expect((await recipient(e1.id, ids.b)).whatsappStatus).toBe('skipped_no_consent');

      const st = await consent.set(companyId, ids.b, { optIn: true, phone: '+971 50 111 0009' });
      expect(st).toMatchObject({ optedIn: true, phone: '971501110009', consentSource: 'web_settings' });
      expect(st.consentedAt).toBeTruthy();
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'REJECTED', ids.actor);
      await flush();
      const e2 = (await events(p, 'workflow_status_changed')).find((e) => e.toStatus === 'REJECTED')!;
      expect((await recipient(e2.id, ids.b)).whatsappStatus).toBe('queued');

      await consent.set(companyId, ids.b, { optIn: false });
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const e3 = (await events(p, 'workflow_status_changed')).filter((e) => e.toStatus === 'APPROVED').pop()!;
      expect((await recipient(e3.id, ids.b)).whatsappStatus).toBe('skipped_opted_out');
      // In-app was created for all three events regardless of consent.
      expect((await inApp(ids.b, p, 'workflow_status_changed')).length).toBe(3);
      const log = await sql`SELECT action FROM user_whatsapp_consent_log WHERE user_id = ${ids.b} ORDER BY created_at`;
      expect(log.map((l) => l.action)).toEqual(['opt_in', 'opt_out']);
      sendTemplateMessage.mockClear(); whatsappJobs.length = 0;
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  describe('bulk operations and aggregation (scenarios 11, 12, 18, 19)', () => {
    async function seedDrawings(p: string, n: number, prefix: string) {
      const out = [];
      for (let i = 0; i < n; i++) out.push(await register(p, `${prefix}-${String(i + 1).padStart(2, '0')}`));
      return out;
    }

    it('11. a bulk update of 10 drawings: 10 traceable in-app rows per member in ONE group; ONE WhatsApp summary per member', async () => {
      const p = await newProject();
      const drs = await seedDrawings(p, 10, 'BULK');
      await clear(p);
      const unreadBefore = (await notifications.getUnreadCount(companyId, ids.b)).count;
      const res = await service.bulkSetWorkflowStatus(companyId, p, drs.map((x) => x.id), 'APPROVED', ids.actor);
      expect(res).toEqual({ updated: 10, failed: 0, failures: [] });
      const evs = await events(p, 'workflow_status_changed');
      expect(evs).toHaveLength(10);
      expect(new Set(evs.map((e) => e.batchId)).size).toBe(1);
      expect(triggerCalls.at(-1)).toBe(evs[0].batchId); // one flush request for the whole operation, after commit
      await flush(evs[0].batchId);
      for (const u of ACTIVE_MEMBERS()) {
        const rows = await inApp(u, p, 'workflow_status_changed');
        expect(rows).toHaveLength(10);                       // every drawing keeps its own traceable row
        expect(new Set(rows.map((r) => r.groupKey)).size).toBe(1); // ...presented as one group
      }
      expect((await notifications.getUnreadCount(companyId, ids.b)).count - unreadBefore).toBe(1); // ten rows, one unread item
      const rows = await deliveries(p);
      expect(rows).toHaveLength(2);                          // a and chair only: no 10-message spam
      expect(rows.every((r) => r.kind === 'batch_summary' && r.eventCount === 10)).toBe(true);
      await sendQueued();
      expect(sendTemplateMessage).toHaveBeenCalledTimes(2);
      const body = (sendTemplateMessage.mock.calls[0] as unknown as string[])[2];
      expect(body).toMatch(/10 status changes/);
      expect(body).toMatch(/\/site-drawings/);
    });

    it('12. an unchanged bulk operation (and an identical re-import) creates no events and no notifications', async () => {
      const p = await newProject();
      const drs = await seedDrawings(p, 5, 'SAME');
      await service.bulkSetWorkflowStatus(companyId, p, drs.map((x) => x.id), 'APPROVED', ids.actor);
      await flush();
      const eventsBefore = (await events(p)).length;
      const notifBefore = (await sql`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${p}`)[0].n;
      await service.bulkSetWorkflowStatus(companyId, p, drs.map((x) => x.id), 'APPROVED', ids.actor); // same status again
      // The same file imported again through the resolver: byte-identical content.
      const sameHash = (await sql`SELECT content_hash FROM site_drawing_revisions WHERE drawing_id = ${drs[0].id}`)[0].contentHash as string;
      await tdb.withTenant(companyId, async (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, {
        companyId, projectId: p, origin: 'import', drawingNumber: 'SAME-01', drawingTitle: 'General Arrangement', revisionNumber: '00', workflowStatus: 'UNDER_REVIEW',
        sourceProvider: 'aconex', extractionStatus: 'CONFIRMED', contentHash: sameHash,
      }));
      await flush();
      expect((await events(p)).length).toBe(eventsBefore);
      expect((await sql`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${p}`)[0].n).toBe(notifBefore);
    });

    it('19. a bulk operation mixing changed and unchanged drawings notifies only for the real changes', async () => {
      const p = await newProject();
      const drs = await seedDrawings(p, 6, 'MIX');
      for (const x of drs.slice(0, 3)) await service.setWorkflowStatus(companyId, p, x.id, x.currentRevision!.id, 'APPROVED', ids.actor);
      await flush(); whatsappJobs.length = 0;
      const before = (await events(p, 'workflow_status_changed')).length;
      await service.bulkSetWorkflowStatus(companyId, p, drs.map((x) => x.id), 'APPROVED', ids.actor);
      const after = await events(p, 'workflow_status_changed');
      expect(after.length - before).toBe(3); // only the three that were not already Approved
      const batchEvents = after.filter((e) => e.batchId);
      expect(batchEvents).toHaveLength(3);
      expect(new Set(batchEvents.map((e) => e.drawingNumber))).toEqual(new Set(['MIX-04', 'MIX-05', 'MIX-06']));
    });

    it('18. two projects updated in one batch are kept apart: separate recipients, separate summaries, no leakage', async () => {
      const p1 = await newProject([ids.actor, ids.a]);
      const p2 = await newProject([ids.actor, ids.other]);
      const [x1, x2] = [await register(p1, 'P1-01'), await register(p2, 'P2-01')];
      const [y1, y2] = [await register(p1, 'P1-02'), await register(p2, 'P2-02')];
      await flush(); whatsappJobs.length = 0;
      const batchId = randomUUID();
      await tdb.withTenant(companyId, async (tx: postgres.TransactionSql) => {
        for (const x of [x1, x2, y1, y2]) {
          const before = await snapshotDrawing(tx, x.id);
          await tx`UPDATE site_drawing_revisions SET workflow_status = 'APPROVED' WHERE id = ${x.currentRevision!.id}`;
          await tx`UPDATE site_drawings SET current_workflow_status = 'APPROVED' WHERE id = ${x.id}`;
          await recordDrawingChange(tx, before, await snapshotDrawing(tx, x.id), { companyId, batchId, actorUserId: ids.actor });
        }
      });
      await flush(batchId);
      expect((await inApp(ids.a, p1, 'workflow_status_changed')).length).toBe(2);
      expect(await inApp(ids.a, p2)).toHaveLength(0);
      expect((await inApp(ids.other, p2, 'workflow_status_changed')).length).toBe(2);
      expect(await inApp(ids.other, p1)).toHaveLength(0);
      const keys = (await sql`SELECT dispatch_key FROM notification_whatsapp_deliveries WHERE project_id IN (${p1}, ${p2})`).map((r) => r.dispatchKey as string);
      expect(keys.every((k) => k.includes(p1) || k.includes(p2))).toBe(true);
      expect((await deliveries(p1)).every((r) => r.projectId === p1)).toBe(true);
      expect((await deliveries(p2)).length).toBe(0); // `other` and `actor` have no consent in p2
    });

    it('aggregation boundaries: the sweeper holds a bulk batch until it has been quiet, but releases a lone event after a short grace', async () => {
      const p = await newProject([ids.actor, ids.a]);
      const drs = await seedDrawings(p, 3, 'SWEEP');
      await flush();
      const batchId = randomUUID();
      for (const x of drs) {
        await tdb.withTenant(companyId, async (tx: postgres.TransactionSql) => {
          const before = await snapshotDrawing(tx, x.id);
          await tx`UPDATE site_drawings SET current_workflow_status = 'APPROVED' WHERE id = ${x.id}`;
          await tx`UPDATE site_drawing_revisions SET workflow_status = 'APPROVED' WHERE id = ${x.currentRevision!.id}`;
          await recordDrawingChange(tx, before, await snapshotDrawing(tx, x.id), { companyId, batchId });
        });
      }
      expect((await dispatcher.processPending(companyId, { sweep: true })).events).toBe(0); // still "in progress"
      await sql`UPDATE drawing_change_events SET occurred_at = now() - interval '3 minutes' WHERE batch_id = ${batchId}`;
      const swept = await dispatcher.processPending(companyId, { sweep: true });
      expect(swept.events).toBe(3);
      expect((await deliveries(p)).filter((x) => x.kind === 'batch_summary')).toHaveLength(1);
      // A single unbatched event: not before the grace period, then yes.
      const lone = await register(p, 'SWEEP-LONE');
      expect((await dispatcher.processPending(companyId, { sweep: true })).events).toBe(0);
      await sql`UPDATE drawing_change_events SET occurred_at = now() - interval '1 minute' WHERE drawing_id = ${lone.id}`;
      expect((await dispatcher.processPending(companyId, { sweep: true })).events).toBe(1);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  describe('reliability (scenarios 13 to 16)', () => {
    it('13. a failed/rolled-back transaction leaves no event and no notification', async () => {
      const p = await newProject();
      const dr = await register(p, 'TX-1300');
      await clear(p);
      const eventsBefore = (await events(p)).length;
      await expect(tdb.withTenant(companyId, async (tx: postgres.TransactionSql) => {
        await resolveIncomingRevision(tx, {
          companyId, projectId: p, origin: 'manual', drawingNumber: 'TX-1300', drawingTitle: 'General Arrangement', revisionNumber: '05',
          workflowStatus: 'APPROVED', sourceProvider: 'internal', extractionStatus: 'MANUAL', contentHash: randomUUID(), fileSizeBytes: 9, uploadedBy: ids.actor,
        });
        expect(await tx`SELECT 1 FROM drawing_change_events WHERE project_id = ${p} AND to_revision = '05'`).toHaveLength(1); // visible inside
        throw new Error('simulated failure after the change');
      })).rejects.toThrow('simulated failure');
      expect((await events(p)).length).toBe(eventsBefore);
      const summary = await flush();
      expect(summary.events).toBe(0);
      expect((await sql`SELECT current_workflow_status FROM site_drawings WHERE id = ${dr.id}`)[0].currentWorkflowStatus).toBe('UNDER_REVIEW');
    });

    it('14. a worker retrying the same event creates no second in-app notification and no second WhatsApp message', async () => {
      const p = await newProject();
      const dr = await register(p, 'RETRY-1400');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const firstInApp = (await sql`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${p}`)[0].n;
      const firstDeliveries = (await deliveries(p)).length;
      await sendQueued();
      const sentOnce = sendTemplateMessage.mock.calls.length;
      // Simulate a crash before the event was marked processed: it is claimed and processed AGAIN.
      await sql`UPDATE drawing_change_events SET status = 'pending' WHERE project_id = ${p} AND event_type = 'workflow_status_changed'`;
      await flush();
      await sendQueued();
      expect((await sql`SELECT count(*)::int AS n FROM notifications WHERE project_id = ${p}`)[0].n).toBe(firstInApp);
      expect((await deliveries(p)).length).toBe(firstDeliveries);
      expect(sendTemplateMessage.mock.calls.length).toBe(sentOnce); // no duplicate WhatsApp
    });

    it('15. a temporary provider failure is recorded, retried safely and observable; success then completes it', async () => {
      const p = await newProject([ids.actor, ids.a]);
      const dr = await register(p, 'TEMP-1500');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const job = whatsappJobs.splice(0)[0];
      sendTemplateMessage.mockRejectedValueOnce(new WhatsAppSendError('WhatsApp API responded 503: unavailable', false, 503));
      await expect(waProcessor.handleDeliver({ data: job.data } as never)).rejects.toThrow('503'); // Bull would retry with backoff
      let [row] = await deliveries(p);
      expect(row).toMatchObject({ status: 'failed', permanentFailure: false, attempts: 1 });
      expect(row.lastError).toMatch(/503/);
      await waProcessor.handleDeliver({ data: job.data } as never); // the retry
      [row] = await deliveries(p);
      expect(row).toMatchObject({ status: 'sent', attempts: 2 });
      expect(row.providerMessageId).toMatch(/^wamid\./);
    });

    it('16. a permanent failure is recorded once and never retried', async () => {
      const p = await newProject([ids.actor, ids.a]);
      const dr = await register(p, 'PERM-1600');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const job = whatsappJobs.splice(0)[0];
      sendTemplateMessage.mockRejectedValueOnce(new WhatsAppSendError('WhatsApp API responded 400: template not approved', true, 400));
      await expect(waProcessor.handleDeliver({ data: job.data } as never)).resolves.toBeUndefined(); // not re-thrown: no retry
      const [row] = await deliveries(p);
      expect(row).toMatchObject({ status: 'failed', permanentFailure: true, attempts: 1 });
      sendTemplateMessage.mockClear();
      await waProcessor.handleDeliver({ data: job.data } as never); // even a replayed job sends nothing
      expect(sendTemplateMessage).not.toHaveBeenCalled();
      expect((await deliveries(p))[0].attempts).toBe(1);
    });

    it('a channel that is not configured is recorded as not configured: in-app still created, nothing pretends to be sent', async () => {
      waConfigured = false;
      const p = await newProject();
      const dr = await register(p, 'NOCFG-1');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      const [ev] = await events(p, 'workflow_status_changed');
      expect((await recipient(ev.id, ids.a)).whatsappStatus).toBe('skipped_not_configured');
      expect(await inApp(ids.a, p, 'workflow_status_changed')).toHaveLength(1);
      expect(whatsappJobs).toHaveLength(0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  describe('access and diagnosis (scenario 17 and the administrator view)', () => {
    it('17. opening the notification link is subject to the existing project/drawing authorisation', async () => {
      const p = await newProject();
      const access = new ProjectAccessService(db, { get: () => undefined } as never);
      const dr = await register(p, 'AUTH-1700');
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush();
      // A member may open it; a colleague of the same company who is not on the project may not; management keeps its
      // company-wide read policy (this is access, never notification eligibility: see scenario 5).
      expect(await access.canAccessProject({ companyId, id: ids.a, companyRole: 'project_engineer' }, p)).toBe(true);
      expect(await access.canAccessProject({ companyId, id: ids.other, companyRole: 'project_engineer' }, p)).toBe(false);
      expect(await access.canAccessProject({ companyId, id: ids.mgmt, companyRole: 'general_manager' }, p)).toBe(true);
      // Notification rows themselves are private to their recipient: another user cannot read or mark them.
      const [n] = await inApp(ids.a, p, 'workflow_status_changed');
      await expect(notifications.markRead(companyId, ids.other, n.id)).rejects.toThrow(/not found/i);
      const otherList = await notifications.findAll(companyId, ids.other, { perPage: 100 });
      expect(otherList.data.some((r) => (r as { id: string }).id === n.id)).toBe(false);
    });

    it('an administrator can see, per project member, why a notification was or was not delivered', async () => {
      const p = await newProject();
      const dr = await register(p, 'ADMIN-1');
      await clear(p);
      await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevision!.id, 'APPROVED', ids.actor);
      await flush(); await sendQueued();
      const [ev] = await events(p, 'workflow_status_changed');
      const explained = await dispatcher.explainEvent(companyId, ev.id);
      const by = (name: string) => explained!.recipients.find((r) => r.firstName === name)!;
      expect(by('a')).toMatchObject({ inAppStatus: 'created', whatsappStatus: 'queued', deliveryStatus: 'sent' });
      expect(by('b')).toMatchObject({ inAppStatus: 'created', deliveryStatus: null });
      expect(by('b').whatsappStatus).toMatch(/^skipped_(no_consent|opted_out)$/); // depends on whether b has ever opted in (scenario 20)
      expect(by('c').whatsappStatus).toBe('skipped_opted_out');
      expect(by('susp').inAppStatus).toBe('skipped_inactive_user');
      expect(explained!.recipients.some((r) => r.firstName === 'mgmt' || r.firstName === 'other')).toBe(false);
      expect(await dispatcher.explainEvent(randomUUID(), ev.id)).toBeNull(); // another company sees nothing
    });
  });
});
