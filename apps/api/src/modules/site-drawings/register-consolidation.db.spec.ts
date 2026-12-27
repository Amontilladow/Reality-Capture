import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';
import { SiteDrawingDashboardService } from './site-drawing-dashboard.service';
import { resolveIncomingRevision } from './drawing-identity';

// Directive 8: the Site Drawing Hub must show ONE row per logical drawing
// (project + normalised number); Aconex and BIM 360 revisions of the same number
// are revisions of one drawing. Real-database proofs, opt-in against a DISPOSABLE
// database (migrations <= 108 + 114 + 115): DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

const NUMBERS = ['M19-M4C-C0-PW-AX-SD-05729', 'M19-M4C-C0-PW-AX-SD-05730', 'M19-M4C-C0-PW-AX-SD-05731', 'M19-M4C-C0-PW-AX-SD-05732'];
const TITLES = ['BS 60 & 90 Min Fire Rated', 'BS 90 Min Fire Rated', 'Non Fire Rated', 'BS 60 Min Fire Rated'];

d('Register consolidation: one row per logical drawing (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); let projectId: string;
  const asTenant = (client: postgres.Sql | postgres.TransactionSql) => ({
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      (client as postgres.Sql).begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  });
  const storage = { getReadUrl: async (k: string) => `https://signed.test/${k}`, generateKey: () => `k/${randomUUID()}.pdf` } as never;
  const mk = (client: postgres.Sql | postgres.TransactionSql) =>
    new SiteDrawingsService(asTenant(client) as never, storage, {} as never, {} as never);

  const incoming = (num: string, title: string, rev: string, provider: string, pid = projectId) => ({
    companyId, projectId: pid, origin: 'sync', drawingNumber: num, drawingTitle: title, revisionNumber: rev, workflowStatus: 'UNKNOWN',
    sourceProvider: provider, extractionStatus: 'CONFIRMED', compareTitle: true, sourceFileId: `${provider}-${num}-${rev}`, contentHash: randomUUID(), fileSizeBytes: 10,
    storageKey: `${companyId}/documents/${pid}/${randomUUID()}.pdf`,
  });

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    projectId = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawing_revision_conflicts WHERE company_id = ${companyId}`;
      await sql`DELETE FROM drawing_change_events WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('NEW data: Aconex Rev 00 then BIM 360 Rev 01 for the same numbers yields 4 drawings, not 7', async () => {
    const run = (r: Record<string, unknown>) => asTenant(sql).withTenant(companyId, (tx) => resolveIncomingRevision(tx, r as never));
    for (let i = 0; i < 4; i++) await run(incoming(NUMBERS[i], TITLES[i], '00', 'aconex'));
    for (let i = 0; i < 3; i++) await run(incoming(NUMBERS[i], TITLES[i], '01', 'bim360'));

    const svc = mk(sql);
    const list = await svc.listDrawings(companyId, projectId, {});
    expect(list.total).toBe(4);
    expect(list.data).toHaveLength(4);
    const byNum = new Map(list.data.map((x) => [x.drawingNumber, x]));
    for (let i = 0; i < 3; i++) expect(byNum.get(NUMBERS[i])!.currentRevision!.revisionNumber).toBe('01');
    expect(byNum.get(NUMBERS[3])!.currentRevision!.revisionNumber).toBe('00');
    const hist = await svc.listRevisions(companyId, projectId, byNum.get(NUMBERS[0])!.id);
    expect(hist.map((r) => r.revisionNumber).sort()).toEqual(['00', '01']);
    expect((await new SiteDrawingDashboardService(asTenant(sql) as never).getDashboardStats(companyId, projectId)).total).toBe(4);
  });

  // Reproduces production as recorded in migration 087's header: the 7 rows exist as
  // SEPARATE site_drawings records (legacy, created before cross-source identity).
  // Seeded inside a transaction that is always rolled back, with the guard disabled.
  const withLegacyDuplicates = async (fn: (svc: SiteDrawingsService, pid: string, downloads: SiteDrawingDownloadsService, dashboard: SiteDrawingDashboardService) => Promise<void>) => {
    class Rollback extends Error {}
    const pid = randomUUID();
    try {
      await sql.begin(async (tx) => {
        await tx`SET LOCAL app.system_bypass = 'true'`;
        await tx`ALTER TABLE site_drawings DISABLE TRIGGER trg_site_drawings_unique_number`;
        await tx`DROP INDEX IF EXISTS site_drawings_project_number_unique`;
        await tx`INSERT INTO projects (id, company_id, name, created_by) VALUES (${pid}, ${companyId}, 'legacy', ${userId})`;
        const seed = async (num: string, title: string, rev: string, provider: 'aconex' | 'bim360', ageDays: number) => {
          const [dr] = await tx`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, source_provider, source_file_id, current_workflow_status, created_at)
            VALUES (${companyId}, ${pid}, ${num}, ${title}, ${provider}, ${`${provider}-${num}`}, 'UNKNOWN', now() - ${ageDays} * interval '1 day') RETURNING id`;
          const [rv] = await tx`INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status, source_provider, source_file_id, content_hash, storage_key, created_at)
            VALUES (${companyId}, ${pid}, ${dr.id}, ${rev}, 'UNKNOWN', ${provider}, ${`${provider}-${num}`}, ${randomUUID()}, ${`k/${randomUUID()}.pdf`}, now() - ${ageDays} * interval '1 day') RETURNING id`;
          await tx`UPDATE site_drawings SET current_revision_id = ${rv.id} WHERE id = ${dr.id}`;
        };
        for (let i = 0; i < 4; i++) await seed(NUMBERS[i], TITLES[i], '00', 'aconex', 3);
        for (let i = 0; i < 3; i++) await seed(NUMBERS[i], TITLES[i], '01', 'bim360', 1);
        const db = { withTenant: async <T>(c: string, f: (s: postgres.TransactionSql) => Promise<T>) => (tx as postgres.TransactionSql).savepoint(async (sp) => { await sp`SELECT set_config('app.current_company_id', ${c}, true)`; return f(sp as unknown as postgres.TransactionSql); }) } as never;
        const svc = new SiteDrawingsService(db, storage, {} as never, {} as never);
        await fn(svc, pid, new SiteDrawingDownloadsService(db, storage, {} as never), new SiteDrawingDashboardService(db));
        throw new Rollback();
      });
    } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };

  it('LEGACY data: seven separate rows for four numbers present as four register rows, newest revision current', async () => {
    await withLegacyDuplicates(async (svc, pid) => {
      const list = await svc.listDrawings(companyId, pid, {});
      expect(list.total).toBe(4);
      expect(list.data).toHaveLength(4);
      const byNum = new Map(list.data.map((x) => [x.drawingNumber, x]));
      for (let i = 0; i < 3; i++) {
        expect(byNum.get(NUMBERS[i])!.currentRevision!.revisionNumber).toBe('01');
        expect(byNum.get(NUMBERS[i])!.currentRevision!.sourceProvider).toBe('bim360');
        expect(byNum.get(NUMBERS[i])!.consolidatedRecordCount).toBe(2);
      }
      expect(byNum.get(NUMBERS[3])!.currentRevision!.revisionNumber).toBe('00');
      expect(byNum.get(NUMBERS[3])!.consolidatedRecordCount).toBeUndefined();
    });
  });

  it('LEGACY data: revision history is one list; the old revision is history, never "current"', async () => {
    await withLegacyDuplicates(async (svc, pid) => {
      const list = await svc.listDrawings(companyId, pid, {});
      const rep = list.data.find((x) => x.drawingNumber === NUMBERS[0])!;
      const hist = await svc.listRevisions(companyId, pid, rep.id);
      expect(hist.map((r) => r.revisionNumber).sort()).toEqual(['00', '01']);
      expect(hist.find((r) => r.revisionNumber === '01')!.isSuperseded).toBe(false);
      expect(hist.find((r) => r.revisionNumber === '00')!.isSuperseded).toBe(true);
    });
  });

  it('LEGACY data: dashboard counters count logical drawings, not records', async () => {
    await withLegacyDuplicates(async (_svc, pid, _downloads, dashboard) => {
      const st = await dashboard.getDashboardStats(companyId, pid);
      expect(st.total).toBe(4);
      expect(st.requiringAttention).toBe(4); // status UNKNOWN: reported as it is, not invented
      expect(st.currentAuthorized).toBe(0);
    });
  });

  it('LEGACY data: search, filters and pagination operate on logical drawings', async () => {
    await withLegacyDuplicates(async (svc, pid) => {
      expect((await svc.listDrawings(companyId, pid, { search: 'Non' })).total).toBe(1);
      expect((await svc.listDrawings(companyId, pid, { workflowStatus: 'UNKNOWN' as never })).total).toBe(4);
      expect((await svc.listDrawings(companyId, pid, { workflowStatus: 'APPROVED' as never })).total).toBe(0);
      const p1 = await svc.listDrawings(companyId, pid, { page: 1, perPage: 2 });
      const p2 = await svc.listDrawings(companyId, pid, { page: 2, perPage: 2 });
      expect(p1.total).toBe(4); expect(p2.total).toBe(4);
      expect(p1.data).toHaveLength(2); expect(p2.data).toHaveLength(2);
      expect(new Set([...p1.data, ...p2.data].map((x) => x.drawingNumber)).size).toBe(4);
    });
  });

  it('LEGACY data: Excel export has one row per logical drawing', async () => {
    await withLegacyDuplicates(async (svc, pid) => {
      const { buffer } = await svc.exportRegister(companyId, pid, {});
      const ExcelJS = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as never);
      const text = wb.worksheets.flatMap((w) => { const out: string[] = []; w.eachRow((r) => out.push(JSON.stringify(r.values))); return out; });
      for (const n of NUMBERS) expect(text.filter((t) => t.includes(n))).toHaveLength(1);
    });
  });

  it('LEGACY data: the stale Rev 00 is view-only (download refused) while Rev 01 is the valid current file', async () => {
    await withLegacyDuplicates(async (svc, pid, downloads) => {
      const list = await svc.listDrawings(companyId, pid, {});
      const rep = list.data.find((x) => x.drawingNumber === NUMBERS[0])!;
      const hist = await svc.listRevisions(companyId, pid, rep.id);
      const rev00 = hist.find((r) => r.revisionNumber === '00')!;
      const rev01 = hist.find((r) => r.revisionNumber === '01')!;
      await expect(downloads.getAuthorizedDownloadUrl(companyId, pid, userId, rev00.id, 'download', 'technical_manager')).rejects.toThrow(/superseded/);
      const ok = await downloads.getAuthorizedDownloadUrl(companyId, pid, userId, rev01.id, 'view', 'technical_manager');
      expect(ok.isSuperseded).toBe(false);
      expect(ok.watermarked).toBe(false);
    });
  });

  it('Different drawing numbers stay separate and a cross-source same-label/different-content file is a conflict, not an overwrite', async () => {
    const run = (r: Record<string, unknown>) => asTenant(sql).withTenant(companyId, (tx) => resolveIncomingRevision(tx, r as never));
    const pid = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${pid}, ${companyId}, 'conflict', ${userId})`;
    const a = await run(incoming('CX-1', 'Plan', '01', 'aconex', pid));
    await run(incoming('CX-2', 'Plan 2', '01', 'aconex', pid));
    const b = await run(incoming('CX-1', 'Plan', '01', 'bim360', pid)); // same label, different bytes
    expect(b.outcome).toBe('conflict');
    expect(b.drawingId).toBe(a.drawingId);
    const svc = mk(sql);
    const list = await svc.listDrawings(companyId, pid, {});
    expect(list.total).toBe(2);
    const cx1 = list.data.find((x) => x.drawingNumber === 'CX-1')!;
    expect(cx1.currentRevision!.id).toBe(a.currentRevisionId); // neither file promoted over the other
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM site_drawing_revision_conflicts WHERE project_id = ${pid} AND status = 'OPEN'`;
    expect(n).toBeGreaterThanOrEqual(1);
    const revs = await sql`SELECT count(*)::int AS n FROM site_drawing_revisions WHERE project_id = ${pid}`;
    expect(revs[0].n).toBeGreaterThanOrEqual(2); // nothing lost
  });
});
