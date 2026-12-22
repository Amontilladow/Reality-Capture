import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingImportProcessor } from './import/site-drawing-import.processor';
import { claimDrawingNumber } from './drawing-number';

// Real-database regression tests for the Drawing Number business rule
// (migration 114 + drawing-number.ts). Opt-in: set DRAWING_DB_TEST_URL to a
// DISPOSABLE Postgres with every migration applied, e.g.
//   DRAWING_DB_TEST_URL='postgres://postgres@localhost:5432/eos_test' pnpm --filter api test drawing-number.db
// Never point this at production: it creates and deletes its own rows only
// (its own company), but it is still a write test. Skipped when unset, so the
// normal unit run and CI without a database are unaffected.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Drawing number uniqueness against a real database', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const otherCompanyId = randomUUID();
  const userId = randomUUID(); const otherUserId = randomUUID(); const batchId = randomUUID();
  const projectA = randomUUID(); const projectB = randomUUID(); const otherCompanyProject = randomUUID();

  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx); }) } as never;
  const storage = {
    getObjectSize: async () => 1024, deleteIfExists: jest.fn(async () => undefined),
    generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const notifications = { create: async () => undefined } as never;
  const service = new SiteDrawingsService(db, storage, {} as never, notifications, {} as never);
  const processor = new SiteDrawingImportProcessor(db, storage, {} as never, { notifyProjectMembers: async () => undefined } as never);

  const key = (c: string, p: string) => `${c}/documents/${p}/${randomUUID()}.pdf`;
  const reg = (projectId: string, num: string, rev: string, title = 'Plan') =>
    service.registerDrawing(companyId, projectId, userId, {
      drawingNumber: num, drawingTitle: title, revisionNumber: rev, workflowStatus: 'UNDER_REVIEW', storageKey: key(companyId, projectId),
    } as never);
  const imp = (projectId: string, num: string, rev: string, hash: string, provider = 'manual_link') =>
    (processor as unknown as { reconcile: (...a: unknown[]) => Promise<string> }).reconcile(
      companyId, projectId, { id: batchId, sourceSystem: provider, uploadedBy: null }, `${num}.pdf`, `k/${randomUUID()}.pdf`, 10, hash,
      { drawingNumber: num, drawingTitle: 'Plan', revisionNumber: rev, confidence: 0.99, source: 'embedded-text' }, 1);
  const count = async (projectId: string) => Number((await sql`SELECT count(*) FROM site_drawings WHERE project_id = ${projectId}`)[0].count);

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 20 });
    for (const [c, u] of [[companyId, userId], [otherCompanyId, otherUserId]]) {
      await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${u}, ${c}, ${u + '@t.co'}, 'T', 'T')`;
    }
    for (const [p, c, u] of [[projectA, companyId, userId], [projectB, companyId, userId], [otherCompanyProject, otherCompanyId, otherUserId]]) {
      await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${c}, ${'p-' + p}, ${u})`;
    }
    await sql`INSERT INTO site_drawing_import_batches (id, company_id, project_id, source_system, original_filename, storage_key, uploaded_by)
      VALUES (${batchId}, ${companyId}, ${projectA}, 'manual_link', 'x.zip', ${`${companyId}/documents/${projectA}/x.zip`}, ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawings WHERE company_id IN (${companyId}, ${otherCompanyId})`;
      await sql`DELETE FROM site_drawing_import_batches WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id IN (${companyId}, ${otherCompanyId})`;
      await sql`DELETE FROM users WHERE company_id IN (${companyId}, ${otherCompanyId})`;
      await sql`DELETE FROM companies WHERE id IN (${companyId}, ${otherCompanyId})`;
    } finally {
      await sql.end({ timeout: 2 });
    }
  });

  describe('individual upload (registerDrawing)', () => {
    it('A-001 Rev 00 creates the drawing; A-001 Rev 01 becomes a revision of the SAME drawing', async () => {
      await expect(reg(projectA, 'A-001', '00')).resolves.toMatchObject({ drawingNumber: 'A-001', resolution: { outcome: 'created' } });
      await expect(reg(projectA, 'A-001', '01')).resolves.toMatchObject({ drawingNumber: 'A-001', resolution: { outcome: 'revision_added' }, currentRevision: { revisionNumber: '01' } });
      await expect(reg(projectA, 'A-002', '00')).resolves.toBeDefined();
      await expect(reg(projectA, 'A-003', '00')).resolves.toBeDefined();
      expect(await count(projectA)).toBe(3);
    });
    it('letter-case and whitespace variants resolve to the same drawing', async () => {
      for (const v of ['a-001', '  A-001  ', 'a-001\t', 'A-001 ']) await expect(reg(projectA, v, '02')).resolves.toMatchObject({ drawingNumber: 'A-001' });
      expect(await count(projectA)).toBe(3);
    });
    it('keeps history: Rev 00 and 01 remain, only the newest is current', async () => {
      const revs = await sql`SELECT r.revision_number, r.is_superseded FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id WHERE d.project_id = ${projectA} AND d.drawing_number = 'A-001' ORDER BY r.created_at`;
      expect(revs.map((r) => r.revisionNumber)).toEqual(['00', '01', '02']);
      expect(revs.map((r) => r.isSuperseded)).toEqual([true, true, false]);
    });
    it('scopes uniqueness to the project: another project and another company may reuse A-001', async () => {
      await expect(reg(projectB, 'A-001', '00')).resolves.toBeDefined();
      await expect(service.registerDrawing(otherCompanyId, otherCompanyProject, otherUserId, {
        drawingNumber: 'A-001', drawingTitle: 'Plan', revisionNumber: '00', workflowStatus: 'UNDER_REVIEW', storageKey: key(otherCompanyId, otherCompanyProject),
      } as never)).resolves.toBeDefined();
    });
    it('rejects renaming a drawing into an existing number but allows keeping its own number', async () => {
      const [a2] = await sql`SELECT id FROM site_drawings WHERE project_id = ${projectA} AND drawing_number = 'A-002'`;
      await expect(service.updateDrawing(companyId, projectA, a2.id, { drawingNumber: ' a-003 ' } as never)).rejects.toMatchObject({ status: 409 });
      await expect(service.updateDrawing(companyId, projectA, a2.id, { drawingNumber: 'a-002', drawingTitle: 'Renamed title' } as never)).resolves.toBeDefined();
    });
    it('live check endpoint agrees with the write path (normalised)', async () => {
      await expect(service.checkDrawingNumberExists(companyId, projectA, '  a-001 ')).resolves.toMatchObject({ exists: true });
      await expect(service.checkDrawingNumberExists(companyId, projectA, 'A-999')).resolves.toMatchObject({ exists: false });
    });
  });

  describe('bulk ZIP import (reconcile)', () => {
    it('creates a drawing, then attaches a later revision to the same record (any case, spacing or source)', async () => {
      await expect(imp(projectA, 'Z-100', '00', 'h-z100-00')).resolves.toBe('created');
      await expect(imp(projectA, 'Z-100', '01', 'h-z100-01')).resolves.toBe('revision_added');
      await expect(imp(projectA, ' z-100 ', '02', 'h2')).resolves.toBe('revision_added');
      await expect(imp(projectA, 'Z-100', '03', 'h3', 'procore')).resolves.toBe('revision_added');
      expect(await sql`SELECT 1 FROM site_drawings WHERE project_id = ${projectA} AND lower(drawing_number) = 'z-100'`).toHaveLength(1);
    });
    it('resolves to a drawing registered through the individual path', async () => {
      await expect(imp(projectA, 'A-001', '03', 'h-a001-03')).resolves.toBe('revision_added');
      expect(await count(projectA)).toBeGreaterThanOrEqual(3);
    });
    it('a byte-identical re-upload is a quiet no-op', async () => {
      await expect(imp(projectA, 'Z-100', '03', 'h3', 'procore')).resolves.toBe('unchanged');
    });
    it('different numbers create separate drawings', async () => {
      await expect(imp(projectA, 'Z-101', '00', 'h-z101')).resolves.toBe('created');
      await expect(imp(projectA, 'Z-102', '00', 'h-z102')).resolves.toBe('created');
    });
  });

  describe('concurrency', () => {
    it('12 parallel register calls for variants of one number: exactly ONE drawing, every revision kept', async () => {
      const variants = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? 'C-900' : i % 3 === 1 ? 'c-900 ' : ' C-900'));
      const results = await Promise.allSettled(variants.map((v, i) => reg(projectA, v, String(i).padStart(2, '0'))));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(12);
      const created = results.filter((r) => r.status === 'fulfilled' && (r as PromiseFulfilledResult<{ resolution: { outcome: string } }>).value.resolution.outcome === 'created');
      expect(created).toHaveLength(1);
      expect(await sql`SELECT 1 FROM site_drawings WHERE project_id = ${projectA} AND lower(btrim(drawing_number)) = 'c-900'`).toHaveLength(1);
      expect(await sql`SELECT 1 FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id WHERE d.project_id = ${projectA} AND lower(btrim(d.drawing_number)) = 'c-900'`).toHaveLength(12);
    });
    it('parallel import + register of the same number: exactly one drawing', async () => {
      const results = await Promise.allSettled([imp(projectA, 'C-901', '00', 'hc1'), reg(projectA, 'c-901', '00'), imp(projectA, 'C-901', '01', 'hc2'), reg(projectA, 'C-901 ', '01')]);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);
      expect(await sql`SELECT 1 FROM site_drawings WHERE project_id = ${projectA} AND lower(btrim(drawing_number)) = 'c-901'`).toHaveLength(1);
    });
    it('database backstop alone (no application guard) also lets exactly one raw INSERT through', async () => {
      const ins = (n: string) => sql`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, source_provider, source_file_id, created_by)
        VALUES (${companyId}, ${projectA}, ${n}, 't', 'internal', ${randomUUID()}, ${userId})`;
      const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => ins(i % 2 ? 'RAW-1' : ' raw-1')));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const err = (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason;
      expect(err.code).toBe('23505');
      expect(err.constraint_name).toBe('site_drawings_project_number_unique');
    });
  });

  describe('register compatibility and legacy data', () => {
    // Re-running migration 114 puts back ITS versions of the uniqueness trigger function and index. Migration 131
    // (Projects Documents Hub) replaced both with category-aware ones, so it is re-applied (it is idempotent) to leave
    // the shared test database as production has it for every suite that runs after this one.
    const restoreLatestIdentityRules = async () => {
      const fs = await import('fs'); const path = await import('path');
      await sql.unsafe(fs.readFileSync(path.join(__dirname, '../../database/migrations/131_projects_documents_hub.sql'), 'utf8'));
    };
    it('explicit Add Revision on an existing drawing still works and keeps history', async () => {
      const [a1] = await sql`SELECT id FROM site_drawings WHERE project_id = ${projectA} AND drawing_number = 'A-001'`;
      const out = await service.addRevision(companyId, projectA, a1.id, userId, {
        revisionNumber: '04', workflowStatus: 'UNDER_REVIEW', storageKey: key(companyId, projectA),
      } as never);
      expect(out.drawingNumber).toBe('A-001');
      const revs = await sql`SELECT revision_number, is_superseded FROM site_drawing_revisions WHERE drawing_id = ${a1.id} ORDER BY created_at`;
      expect(revs.map((r) => r.revisionNumber)).toEqual(expect.arrayContaining(['00', '01', '04']));
      expect(revs.find((r) => r.revisionNumber === '00')!.isSuperseded).toBe(true);
    });
    it('legacy duplicates (created before the rule) stay readable and editable, and migration 114 does not fail on them', async () => {
      await sql`ALTER TABLE site_drawings DISABLE TRIGGER trg_site_drawings_unique_number`;
      await sql`DROP INDEX IF EXISTS site_drawings_project_number_unique`;
      const mk = () => sql`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, source_provider, source_file_id, created_by)
        VALUES (${companyId}, ${projectB}, 'LEG-1', 'legacy', 'internal', ${randomUUID()}, ${userId}) RETURNING id`;
      const [one] = await mk(); await mk();
      await sql`ALTER TABLE site_drawings ENABLE TRIGGER trg_site_drawings_unique_number`;
      // a status/title update on a legacy duplicate is not blocked
      await expect(sql`UPDATE site_drawings SET current_workflow_status = 'APPROVED', drawing_title = 'still editable' WHERE id = ${one.id}`).resolves.toBeDefined();
      // ...and a new upload under that number attaches to the OLDEST legacy record, never a third one
      await expect(reg(projectB, 'leg-1', '00')).resolves.toMatchObject({ id: expect.any(String) });
      expect(await sql`SELECT 1 FROM site_drawings WHERE project_id = ${projectB} AND drawing_number = 'LEG-1'`).toHaveLength(2);
      // re-running the migration is safe with duplicates present: warns, skips the index, changes no data
      const fs = await import('fs'); const path = await import('path');
      const ddl = fs.readFileSync(path.join(__dirname, '../../database/migrations/114_site_drawing_number_uniqueness.sql'), 'utf8');
      await expect(sql.unsafe(ddl)).resolves.toBeDefined();
      expect(await sql`SELECT 1 FROM pg_indexes WHERE indexname = 'site_drawings_project_number_unique'`).toHaveLength(0);
      expect(await count(projectB)).toBeGreaterThanOrEqual(3);
      // cleanup the legacy duplicates and restore the index for any later run
      await sql`DELETE FROM site_drawings WHERE project_id = ${projectB} AND drawing_number = 'LEG-1'`;
      await sql.unsafe(ddl);
      expect(await sql`SELECT 1 FROM pg_indexes WHERE indexname = 'site_drawings_project_number_unique'`).toHaveLength(1);
      await restoreLatestIdentityRules();
    });
    it('Unicode whitespace (NBSP, em space, BOM) normalises identically in the application and the database', async () => {
      await expect(reg(projectA, 'U\u00a0100', '00')).resolves.toBeDefined();
      for (const [i, v] of ['u 100', ' U\u2003\u2003100\ufeff', 'U\u3000100', 'u\u00a0\u00a0100\t'].entries()) {
        await expect(reg(projectA, v, String(i + 1).padStart(2, '0'))).resolves.toMatchObject({ drawingNumber: 'U\u00a0100' });
      }
      expect(await sql`SELECT 1 FROM site_drawings WHERE project_id = ${projectA} AND lower(btrim(replace(drawing_number, E'\\u00a0', ' '))) = 'u 100'`).toHaveLength(1);
      // the database backstop alone agrees (raw INSERT bypassing the application)
      await expect(sql`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, current_workflow_status)
        VALUES (${companyId}, ${projectA}, ${'u\u00a0100'}, 'bypass', 'UNDER_REVIEW')`).rejects.toMatchObject({ code: '23505' });
      expect(await service.checkDrawingNumberExists(companyId, projectA, 'U 100')).toBeTruthy();
    });
    it('moving a drawing to another project is blocked when that project already holds the number, and allowed when it does not', async () => {
      const a = await reg(projectA, 'MV-1', '00'); await reg(projectB, 'MV-1', '00');
      await expect(sql`UPDATE site_drawings SET project_id = ${projectB} WHERE id = ${(a as { id: string }).id}`).rejects.toMatchObject({ code: '23505' });
      const b = await reg(projectA, 'MV-2', '00');
      await expect(sql`UPDATE site_drawings SET project_id = ${projectB} WHERE id = ${(b as { id: string }).id}`).resolves.toBeDefined();
    });
    it('migration 114 is idempotent: applying it again on a clean register changes no data and keeps exactly one index and one trigger', async () => {
      const fs = await import('fs'); const path = await import('path');
      const ddl = fs.readFileSync(path.join(__dirname, '../../database/migrations/114_site_drawing_number_uniqueness.sql'), 'utf8');
      const before = Number((await sql`SELECT count(*) FROM site_drawings WHERE company_id = ${companyId}`)[0].count);
      await sql.unsafe(ddl); await sql.unsafe(ddl);
      expect(Number((await sql`SELECT count(*) FROM site_drawings WHERE company_id = ${companyId}`)[0].count)).toBe(before);
      expect(await sql`SELECT 1 FROM pg_indexes WHERE indexname = 'site_drawings_project_number_unique'`).toHaveLength(1);
      expect(await sql`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_site_drawings_unique_number' AND NOT tgisinternal`).toHaveLength(1);      await restoreLatestIdentityRules();
    });
    it('claimDrawingNumber is exported for any new write path', () => { expect(typeof claimDrawingNumber).toBe('function'); });
  });
});
