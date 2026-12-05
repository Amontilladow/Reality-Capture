import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ServiceUnavailableException } from '@nestjs/common';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingImportService } from './site-drawing-import.service';
import { resolveIncomingRevision, ConflictQueueUnavailableError } from './drawing-identity';
import { resetDrawingOutboxAvailabilityForTests } from './drawing-change-events';
import { DuplicateDrawingNumberException } from './drawing-number';
import { PDFDocument } from 'pdf-lib';

// Real-database proofs for the remaining identity / protection / migration rules.
// Opt-in against a DISPOSABLE database (migrations <= 108 + 109 + 110): DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Identity paths without the resolver, fail-closed behaviour and migration 110 (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const otherCompany = randomUUID(); const userId = randomUUID(); let projectId: string;
  const dbImpl = { withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) };
  const db = dbImpl as never;
  const objects = new Map<string, Buffer>();
  const signed: string[] = [];
  let failDownload = false;
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? null,
    download: async (k: string) => { if (failDownload) throw new Error('storage unavailable'); const b = objects.get(k); if (!b) throw new Error('missing'); return b; },
    upload: async (k: string, b: Buffer) => { objects.set(k, b); },
    getReadUrl: async (k: string) => { signed.push(k); return `https://signed.test/${k}`; },
    deleteIfExists: async () => undefined, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const service = new SiteDrawingsService(db, storage, {} as never, { create: async () => undefined } as never, {} as never);
  const importService = new SiteDrawingImportService(db, storage, {} as never);

  const count = async () => (await sql`SELECT count(*)::int AS n FROM site_drawings WHERE project_id = ${projectId}`)[0].n as number;
  const incoming = (num: string, rev: string, o: Record<string, unknown> = {}) => ({
    companyId, projectId, origin: 'import', drawingNumber: num, drawingTitle: 'GA', revisionNumber: rev, workflowStatus: 'UNDER_REVIEW',
    sourceProvider: 'aconex', extractionStatus: 'CONFIRMED', contentHash: randomUUID(), fileSizeBytes: 10, storageKey: `${companyId}/documents/${projectId}/${randomUUID()}.pdf`, ...o,
  });

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    resetDrawingOutboxAvailabilityForTests();
    for (const c of [companyId, otherCompany]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    projectId = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
  });
  afterAll(async () => {
    try {
      for (const c of [companyId, otherCompany]) {
        await sql`DELETE FROM site_drawing_revision_conflicts WHERE company_id = ${c}`;
        await sql`DELETE FROM drawing_change_events WHERE company_id = ${c}`;
        await sql`DELETE FROM site_drawings WHERE company_id = ${c}`;
        await sql`DELETE FROM user_whatsapp_consent WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  describe('rename, split and resolve-review cannot create a duplicate identity (they reject instead of attaching)', () => {
    it('split-as-new-drawing into an EXISTING number (any case or spacing) is refused and creates nothing', async () => {
      await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('SPL-1', '00') as never));
      const a = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('SPL-2', '00') as never));
      // a second revision of SPL-2 to split away
      const b = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('SPL-2', '01') as never));
      const before = await count();
      await expect(importService.splitRevisionAsNewDrawing(companyId, projectId, a.revisionId!, { drawingNumber: '  spl-1 ', drawingTitle: 'x', reviewNotes: 'n' } as never))
        .rejects.toBeInstanceOf(DuplicateDrawingNumberException);
      expect(await count()).toBe(before);
      // and a genuinely new number is allowed
      await importService.splitRevisionAsNewDrawing(companyId, projectId, a.revisionId!, { drawingNumber: 'SPL-9', drawingTitle: 'Split', reviewNotes: 'n' } as never);
      expect(await count()).toBe(before + 1);
      void b;
    });

    it('resolve-review renaming into an existing number is refused; the drawing keeps its number', async () => {
      await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('RR-1', '00') as never));
      const r2 = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('RR-2', '00') as never));
      const before = await count();
      await expect(importService.resolveReview(companyId, projectId, r2.revisionId!, { drawingNumber: 'rr-1', reviewNotes: 'n', extractionStatus: 'CONFIRMED' } as never))
        .rejects.toBeInstanceOf(DuplicateDrawingNumberException);
      expect(await count()).toBe(before);
      expect((await sql`SELECT drawing_number FROM site_drawings WHERE id = ${r2.drawingId}`)[0].drawingNumber).toBe('RR-2');
    });

    it('a raw SQL rename or insert that bypasses every service is stopped by the database trigger', async () => {
      await expect(sql`UPDATE site_drawings SET drawing_number = ' rr-1' WHERE project_id = ${projectId} AND drawing_number = 'RR-2'`).rejects.toMatchObject({ code: '23505' });
    });
  });

  describe('the legacy "-vN" fallback is gone: without the conflict queue the operation FAILS and stores nothing', () => {
    it('a conflicting file with the queue table missing raises an actionable error, rolls back, and invents no revision label', async () => {
      const first = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('NOQ-1', '02', { contentHash: 'h1', fileSizeBytes: 10 }) as never));
      const revisionsBefore = (await sql`SELECT revision_number FROM site_drawing_revisions WHERE drawing_id = ${first.drawingId}`).map((r) => r.revisionNumber);
      await sql`ALTER TABLE site_drawing_revision_conflicts RENAME TO site_drawing_revision_conflicts_hidden`;
      try {
        await expect(dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('NOQ-1', '02', { contentHash: 'h2', fileSizeBytes: 11 }) as never)))
          .rejects.toBeInstanceOf(ConflictQueueUnavailableError);
        await expect(dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('NOQ-1', '02', { contentHash: 'h3', fileSizeBytes: 12 }) as never)))
          .rejects.toThrow(/migration 110/);
      } finally {
        await sql`ALTER TABLE site_drawing_revision_conflicts_hidden RENAME TO site_drawing_revision_conflicts`;
      }
      const revisionsAfter = (await sql`SELECT revision_number FROM site_drawing_revisions WHERE drawing_id = ${first.drawingId}`).map((r) => r.revisionNumber);
      expect(revisionsAfter).toEqual(revisionsBefore);
      expect(revisionsAfter.some((r) => /-v\d+$|copy/i.test(r as string))).toBe(false);
    });

    it('with the queue present the same conflict is preserved as a record, and no revision label is ever invented', async () => {
      const res = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('NOQ-1', '02', { contentHash: 'h9', fileSizeBytes: 99 }) as never));
      expect(res.outcome).toBe('conflict');
      expect(res.conflictId).toBeTruthy();
      expect((await sql`SELECT revision_number FROM site_drawing_revisions WHERE drawing_id = ${res.drawingId}`).every((r) => !/-v\d+$/.test(r.revisionNumber as string))).toBe(true);
    });
  });

  describe('superseded protection fails closed (real database, real PDF)', () => {
    it('if the watermarked copy cannot be produced the request fails with 503 and the original is never signed', async () => {
      const pdf = await PDFDocument.create(); pdf.addPage([200, 200]);
      const key0 = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
      objects.set(key0, Buffer.from(await pdf.save()));
      const r0 = await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('SUP-1', '00', { storageKey: key0, contentHash: 's0' }) as never));
      await dbImpl.withTenant(companyId, (tx: postgres.TransactionSql) => resolveIncomingRevision(tx, incoming('SUP-1', '01', { contentHash: 's1' }) as never));
      signed.length = 0; failDownload = true;
      try {
        await expect(service.getAuthorizedDownloadUrl(companyId, projectId, userId, r0.revisionId!, 'view')).rejects.toBeInstanceOf(ServiceUnavailableException);
      } finally { failDownload = false; }
      expect(signed).not.toContain(key0);
      expect(signed).toHaveLength(0);
      // a corrupt original also fails closed rather than falling back to it
      objects.set(key0, Buffer.from('not a pdf'));
      await expect(service.getAuthorizedDownloadUrl(companyId, projectId, userId, r0.revisionId!, 'view')).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(signed).not.toContain(key0);
    });
  });

  describe('migration 110 (applied to the disposable database)', () => {
    const NEW_TABLES = ['drawing_change_events', 'drawing_change_event_recipients', 'user_whatsapp_consent', 'user_whatsapp_consent_log', 'site_drawing_revision_conflicts'];

    it('every new tenant table has forced row-level security with tenant and system policies', async () => {
      const rows = await sql`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY(${NEW_TABLES})`;
      expect(rows).toHaveLength(NEW_TABLES.length);
      for (const r of rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
      const pol = await sql`SELECT tablename, policyname FROM pg_policies WHERE tablename = ANY(${NEW_TABLES})`;
      for (const t of NEW_TABLES) expect(pol.filter((p) => p.tablename === t).map((p) => p.policyname).sort()).toEqual(['system_bypass', 'tenant_isolation']);
    });

    it('tenant isolation holds for the application role: another company sees none of these rows, and cannot insert into ours', async () => {
      await sql`INSERT INTO user_whatsapp_consent (company_id, user_id, opted_in, phone_e164) VALUES (${companyId}, ${userId}, true, '971500000001')`;
      const asApp = async <T>(company: string, fn: (tx: postgres.TransactionSql) => Promise<T>) => sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_user`; await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql);
      });
      expect((await asApp(companyId, (tx) => tx`SELECT 1 FROM user_whatsapp_consent`)).length).toBe(1);
      expect((await asApp(otherCompany, (tx) => tx`SELECT 1 FROM user_whatsapp_consent`)).length).toBe(0);
      expect((await asApp(otherCompany, (tx) => tx`SELECT 1 FROM drawing_change_events`)).length).toBe(0);
      await expect(asApp(otherCompany, (tx) => tx`INSERT INTO user_whatsapp_consent (company_id, user_id, opted_in) VALUES (${companyId}, ${randomUUID()}, false)`)).rejects.toThrow();
      // with no company context the application role sees nothing at all
      expect((await sql.begin(async (tx) => { await tx`SET LOCAL ROLE app_user`; return tx`SELECT 1 FROM site_drawing_revision_conflicts`; })).length).toBe(0);
    });

    it('the application role holds the privileges it needs on every new table', async () => {
      const rows = await sql`SELECT c.relname, has_table_privilege('app_user', c.oid, 'SELECT,INSERT,UPDATE') AS ok FROM pg_class c WHERE relname = ANY(${NEW_TABLES})`;
      expect(rows.every((r) => r.ok)).toBe(true);
    });

    it('the unique indexes that give idempotency exist', async () => {
      const idx = (await sql`SELECT indexname FROM pg_indexes WHERE tablename IN ('drawing_change_events', 'notifications', 'notification_whatsapp_deliveries', 'site_drawing_revision_conflicts', 'drawing_change_event_recipients')`).map((r) => r.indexname as string);
      expect(idx.some((n) => /idempotency|company_id_idempotency_key/.test(n))).toBe(true);
      expect(idx.some((n) => /dispatch/.test(n))).toBe(true);
      expect(idx).toContain('uq_revision_conflicts_open_hash');
      expect(idx.some((n) => /event_id_user_id/.test(n))).toBe(true);
    });

    it('applying the file again changes nothing (idempotent) and records itself once', async () => {
      const file = readFileSync(join(__dirname, '../../database/pending-migrations/110_drawing_change_notifications.sql'), 'utf8');
      const cols = async () => (await sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_name = ANY(${NEW_TABLES}) ORDER BY 1, 2`).length;
      const before = await cols();
      await sql.unsafe(file);
      await sql.unsafe(file);
      expect(await cols()).toBe(before);
      expect((await sql`SELECT count(*)::int AS n FROM _migrations WHERE filename = '110_drawing_change_notifications.sql'`)[0].n).toBe(1);
    });

    it('is purely additive: it contains no destructive statement against existing business tables', () => {
      const file = readFileSync(join(__dirname, '../../database/pending-migrations/110_drawing_change_notifications.sql'), 'utf8').replace(/^--.*$/gm, '');
      expect(file).not.toMatch(/\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
    });
  });
});
