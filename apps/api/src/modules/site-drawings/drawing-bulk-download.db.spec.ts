import postgres from 'postgres';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';

// Real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('bulk download of current revisions as one ZIP (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID(); const otherProject = randomUUID();
  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? null, download: async (k: string) => { const b = objects.get(k); if (!b) throw new Error('missing'); return b; },
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async () => undefined, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const svc = new SiteDrawingsService(db, storage, {} as never, {} as never);
  const downloads = new SiteDrawingDownloadsService(db, storage, {} as never);
  const realFetch = global.fetch;

  const mkPdf = async (label: string) => { const doc = await PDFDocument.create(); doc.addPage([600, 400]).drawText(label, { x: 20, y: 300, size: 18 }); return Buffer.from(await doc.save()); };
  const register = async (project: string, num: string, label: string) => {
    const storageKey = `${companyId}/documents/${project}/${randomUUID()}.pdf`;
    objects.set(storageKey, await mkPdf(label));
    return svc.registerDrawing(companyId, project, userId, { drawingNumber: num, drawingTitle: 'T', revisionNumber: '00', workflowStatus: 'APPROVED', storageKey } as never);
  };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    for (const p of [projectId, otherProject]) await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${companyId}, ${'p-' + p}, ${userId})`;
    global.fetch = (async (u: string) => {
      const key = String(u).replace('https://signed.test/', '');
      const b = objects.get(key);
      return b ? { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : { ok: false, status: 404 };
    }) as never;
  });
  afterAll(async () => {
    global.fetch = realFetch;
    try {
      await sql`DELETE FROM audit_log WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('zips the stamped current revision of each selected drawing, named by number and revision, and audits each', async () => {
    const a = await register(projectId, 'P0059-K00555-M4C-XXXX-XX-SD-CW-000004', 'DRAWING A');
    const b = await register(projectId, 'P0059-K00555-M4C-RV06-00-SD-ST-000001', 'DRAWING B');
    const out = await downloads.bulkDownloadCurrent(companyId, projectId, userId, [a.id, b.id, a.id], 'technical_manager');
    expect(out).toMatchObject({ included: 2, skipped: 0 });
    expect(out.filename).toMatch(/^drawings_\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = await JSZip.loadAsync(out.buffer);
    expect(Object.keys(zip.files).sort()).toEqual(['P0059-K00555-M4C-RV06-00-SD-ST-000001_Rev-00.pdf', 'P0059-K00555-M4C-XXXX-XX-SD-CW-000004_Rev-00.pdf']);
    for (const f of Object.values(zip.files)) {
      const pdf = await PDFDocument.load(await f.async('nodebuffer'));
      expect(pdf.getPageCount()).toBe(1); // a real PDF, stamped copy (stamp content added on top)
    }
    const audits = await sql`SELECT count(*)::int AS n FROM audit_log WHERE company_id = ${companyId} AND action = 'site_drawing.downloaded'`;
    expect(audits[0].n).toBe(2);
  });

  it('lists anything left out in NOT_INCLUDED.txt instead of dropping it silently, and never reaches into another project', async () => {
    const a = await register(projectId, 'BULK-OK-1', 'OK');
    const foreign = await register(otherProject, 'BULK-FOREIGN-1', 'FOREIGN');
    const out = await downloads.bulkDownloadCurrent(companyId, projectId, userId, [a.id, foreign.id], 'technical_manager');
    expect(out).toMatchObject({ included: 1, skipped: 1 });
    const zip = await JSZip.loadAsync(out.buffer);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['BULK-OK-1_Rev-00.pdf', 'NOT_INCLUDED.txt']));
    expect(await zip.file('NOT_INCLUDED.txt')!.async('string')).toContain(foreign.id);
  });

  it('refuses nothing-to-download and over-limit requests', async () => {
    await expect(downloads.bulkDownloadCurrent(companyId, projectId, userId, [], 'technical_manager')).rejects.toThrow('Select at least one');
    await expect(downloads.bulkDownloadCurrent(companyId, projectId, userId, Array.from({ length: 26 }, () => randomUUID()), 'technical_manager')).rejects.toThrow('at most 25');
    await expect(downloads.bulkDownloadCurrent(companyId, projectId, userId, [randomUUID()], 'technical_manager')).rejects.toThrow('Nothing could be downloaded');
  });
});
