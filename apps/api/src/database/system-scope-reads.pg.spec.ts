/**
 * Real-PostgreSQL proof of migration 146: public document share links open, and stuck WhatsApp deliveries are
 * recovered, when the API runs as the RLS-subject role. DISPOSABLE DATABASE ONLY: skipped unless REQ_PG_URL
 * (runtime role app_user) and REQ_PG_ADMIN_URL (owner role) are set and the database name contains "scratch" or
 * "test". Suites that connect as the owner cannot see this defect, because the owner is not subject to RLS.
 */
import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { DatabaseService } from './database.service';
import { DocumentsService } from '../modules/documents/documents.service';
import { DrawingChangeNotificationService } from '../modules/site-drawings/notifications/drawing-change-notification.service';

const RT = process.env.REQ_PG_URL; const ADM = process.env.REQ_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;

d('system-scope access to share links and WhatsApp deliveries (real PostgreSQL)', () => {
  let rt: postgres.Sql; let adm: postgres.Sql; let db: DatabaseService;
  const tenant = () => ({ company: randomUUID(), user: randomUUID(), project: randomUUID(), document: randomUUID(), notification: randomUUID(), token: randomUUID() });
  const a = tenant(); const b = tenant();
  const both = [a.company, b.company];

  beforeAll(async () => {
    rt = postgres(RT!, { max: 1, onnotice: () => {}, transform: postgres.camel });
    adm = postgres(ADM!, { max: 1, onnotice: () => {}, transform: postgres.camel });
    db = new DatabaseService(rt);
    for (const t of [a, b]) {
      await adm`INSERT INTO companies (id, name, slug) VALUES (${t.company}, 'Sys', ${'sys-' + t.company})`;
      await adm`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
                VALUES (${t.user}, ${t.company}, ${t.user + '@m4os.test'}, 'S', 'T', 'company_admin')`;
      await adm`INSERT INTO projects (id, company_id, name, created_by) VALUES (${t.project}, ${t.company}, 'P', ${t.user})`;
      await adm`INSERT INTO documents (id, company_id, project_id, doc_type, title, uploaded_by, storage_key)
                VALUES (${t.document}, ${t.company}, ${t.project}, (enum_range(NULL::doc_type_enum))[1], ${'Doc ' + t.company}, ${t.user}, 'k/doc.pdf')`;
      await adm`INSERT INTO document_external_shares (company_id, project_id, document_id, token, expires_at, created_by)
                VALUES (${t.company}, ${t.project}, ${t.document}, ${t.token}, now() + interval '1 day', ${t.user})`;
      await adm`INSERT INTO notifications (id, company_id, user_id, type, title) VALUES (${t.notification}, ${t.company}, ${t.user}, 'x', 'N')`;
    }
  });

  afterAll(async () => {
    try {
      await adm`DELETE FROM notification_whatsapp_deliveries WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM notifications WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM document_external_shares WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM documents WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM projects WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM users WHERE company_id IN ${adm(both)}`;
      await adm`DELETE FROM companies WHERE id IN ${adm(both)}`;
    } finally { await rt.end(); await adm.end(); }
  });

  const delivery = async (t: typeof a, status: string, ageMinutes: number) => {
    const id = randomUUID();
    await adm`INSERT INTO notification_whatsapp_deliveries (id, company_id, notification_id, to_phone, status, dispatch_key, created_at, last_attempted_at)
              VALUES (${id}, ${t.company}, ${t.notification}, '+971500000000', ${status}, ${id},
                      now() - make_interval(mins => ${ageMinutes}::int), now() - make_interval(mins => ${ageMinutes}::int))`;
    return id;
  };

  it('runs as a role that row-level security applies to', async () => {
    const [r] = await rt`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('a public share link opens its own document; unknown, expired and revoked links are refused', async () => {
    const docs = new DocumentsService(db, { getReadUrl: async (k: string) => `https://signed.test/${k}` } as never, {} as never);
    await expect(docs.getByToken(a.token)).resolves.toMatchObject({ title: `Doc ${a.company}`, downloadUrl: 'https://signed.test/k/doc.pdf' });
    await expect(docs.getByToken(b.token)).resolves.toMatchObject({ title: `Doc ${b.company}` });
    const [used] = await adm`SELECT used_at FROM document_external_shares WHERE token = ${a.token}`;
    expect(used.usedAt).not.toBeNull();

    await expect(docs.getByToken(randomUUID())).rejects.toMatchObject({ response: { code: 'LINK_INVALID' } });
    await adm`UPDATE document_external_shares SET expires_at = now() - interval '1 min' WHERE token = ${a.token}`;
    await expect(docs.getByToken(a.token)).rejects.toMatchObject({ response: { code: 'LINK_EXPIRED' } });
    await adm`UPDATE document_external_shares SET revoked_at = now() WHERE token = ${b.token}`;
    await expect(docs.getByToken(b.token)).rejects.toMatchObject({ response: { code: 'LINK_REVOKED' } });
  });

  it('the sweep re-queues recent stuck messages, never old ones, and flags sends with no recorded outcome', async () => {
    const recentA = await delivery(a, 'pending', 10); const recentB = await delivery(b, 'pending', 10);
    const justNow = await delivery(a, 'pending', 0); const old = await delivery(a, 'pending', 25 * 60);
    const lost = await delivery(b, 'sending', 30); const inFlight = await delivery(b, 'sending', 1);
    const add = jest.fn(async (_name: string, _data: { companyId: string; deliveryId: string }) => undefined);
    const dispatcher = new DrawingChangeNotificationService(db, {} as never, {} as never, {} as never, { add } as never);
    jest.spyOn(dispatcher, 'processPending').mockResolvedValue(undefined as never); // drawing events have their own suites
    await dispatcher.sweepAll();

    const queued = add.mock.calls.map(([, data]) => data);
    expect(queued).toContainEqual({ companyId: a.company, deliveryId: recentA });
    expect(queued).toContainEqual({ companyId: b.company, deliveryId: recentB });
    expect(queued.map((q) => q.deliveryId)).not.toContain(justNow);
    expect(queued.map((q) => q.deliveryId)).not.toContain(old);
    const rows = await adm`SELECT id, status FROM notification_whatsapp_deliveries WHERE id IN ${adm([lost, inFlight])}`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [lost]: 'unknown', [inFlight]: 'sending' });
  });

  it.each(['document_external_shares', 'notification_whatsapp_deliveries'])('%s: a tenant still sees only its own rows, and no context sees none', async (table) => {
    await delivery(a, 'sent', 1); await delivery(b, 'sent', 1);
    const companies = (sql: postgres.Sql | postgres.TransactionSql) =>
      sql<{ companyId: string }[]>`SELECT DISTINCT company_id FROM ${sql(table)} WHERE company_id IN ${sql(both)}`.then((r) => r.map((x) => x.companyId).sort());
    expect(await db.withTenant(a.company, companies)).toEqual([a.company]);
    expect(await db.withTenant(b.company, companies)).toEqual([b.company]);
    expect(await companies(rt)).toEqual([]);
    expect(await db.withSystemBypass(companies)).toEqual([...both].sort());
  });

  it('system scope gets no more than it needs: share links are read-only, deliveries cannot be created or deleted', async () => {
    expect(await db.withSystemBypass((sql) => sql`UPDATE document_external_shares SET revoked_at = NULL WHERE company_id IN ${sql(both)} RETURNING id`)).toHaveLength(0);
    for (const table of ['document_external_shares', 'notification_whatsapp_deliveries']) {
      expect(await db.withSystemBypass((sql) => sql`DELETE FROM ${sql(table)} WHERE company_id IN ${sql(both)} RETURNING id`)).toHaveLength(0);
    }
    await expect(db.withSystemBypass((sql) => sql`
      INSERT INTO notification_whatsapp_deliveries (company_id, notification_id, to_phone) VALUES (${a.company}, ${a.notification}, '+971500000000')`)).rejects.toThrow(/row-level security/);
  });
});
