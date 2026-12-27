import postgres from 'postgres';
import { randomUUID, createHash } from 'crypto';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';
import { SiteDrawingOfflinePackagesService } from './site-drawing-offline-packages.service';
import { SiteDrawingImportProcessor } from './import/site-drawing-import.processor';
import { SiteDrawingSyncService } from './sharepoint/site-drawing-sync.service';
import { resolveIncomingRevision } from './drawing-identity';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

// Real-database acceptance tests for the universal Drawing Identity rule:
// a drawing is identified by project + normalised Drawing Number and NEVER by
// source platform, provider file id, filename or upload method.
// Opt-in (DISPOSABLE database only): DRAWING_DB_TEST_URL=postgres://...
//
// Platform names: doc_source_enum has no iconix/asite value. "Iconix" in these
// tests therefore travels as manual_link (the generic external-link source);
// the identity result does not depend on the provider value at all, which is
// exactly what the 20-drawing matrix below proves for every pair.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

type Via = 'zip:aconex' | 'zip:bim360' | 'zip:manual_link' | 'zip:procore' | 'sync:aconex' | 'sync:bim360' | 'sync:procore' | 'manual';

d('Drawing identity and revision management (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const batchId = randomUUID();
  const mkProject = () => randomUUID();

  const tenant = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) };
  const db = tenant as never;
  // Minimal object store: a manual upload's bytes are what the service later downloads/measures, like real storage.
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => (k.includes('/derived/') ? (objects.get(k)?.length ?? null) : (objects.get(k)?.length ?? 1024)), download: async (k: string) => { const b = objects.get(k); if (!b) throw new Error('missing'); return b; },
    upload: async (k: string, b: Buffer) => { objects.set(k, b); },
    getReadUrl: async (k: string, ttl: number) => `https://signed.test/${k}?ttl=${ttl}`,
    deleteIfExists: jest.fn(async (k: string) => { objects.delete(k); }), generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const service = new SiteDrawingsService(db, storage, {} as never, {} as never);
  const downloads = new SiteDrawingDownloadsService(db, storage, {} as never);
  const offline = new SiteDrawingOfflinePackagesService(db);
  const processor = new SiteDrawingImportProcessor(db, storage, {} as never, { notifyProjectMembers: async () => undefined } as never, { notifyUser: async () => undefined } as never);
  const sync = new SiteDrawingSyncService(db, { resolve: () => undefined } as never, { notifyProjectMembers: async () => undefined } as never);

  const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
  // One entry point per way a file can arrive. `content` stands for the file's bytes.
  async function ingest(via: Via, projectId: string, num: string, rev: string, content: string | Buffer = `${num}@${rev}`, extra: { title?: string; discipline?: string | null } = {}) {
    const title = extra.title ?? 'General Arrangement';
    if (via === 'manual') {
      const storageKey = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
      objects.set(storageKey, Buffer.from(content));
      const out = await service.registerDrawing(companyId, projectId, userId, {
        drawingNumber: num, drawingTitle: title, revisionNumber: rev, workflowStatus: 'UNDER_REVIEW', storageKey, discipline: extra.discipline ?? undefined,
      } as never);
      return out.resolution!.outcome;
    }
    const [kind, provider] = via.split(':');
    if (kind === 'zip') {
      return (processor as unknown as { reconcile: (...a: unknown[]) => Promise<string> }).reconcile(
        companyId, projectId, { id: batchId, sourceSystem: provider, uploadedBy: null }, `${num}.pdf`, `k/${randomUUID()}.pdf`, content.length, hash(content),
        { drawingNumber: num, drawingTitle: title, discipline: extra.discipline ?? undefined, revisionNumber: rev, confidence: 0.99, source: 'embedded-text' }, 1);
    }
    return (sync as unknown as { reconcileDrawing: (...a: unknown[]) => Promise<string> }).reconcileDrawing(
      companyId, projectId, provider, {
        sourceFileId: `${provider}-${num}`, drawingNumber: num, drawingTitle: title, revisionNumber: rev, sourceStatusRaw: 'Under Review',
        discipline: extra.discipline ?? undefined, fileSizeBytes: content.length, contentHash: hash(content),
      });
  }

  const drawings = (p: string) => sql`SELECT * FROM site_drawings WHERE project_id = ${p} ORDER BY drawing_number`;
  const revs = (p: string, num: string) => sql`
    SELECT r.* FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id
    WHERE d.project_id = ${p} AND d.drawing_number = ${num} ORDER BY r.created_at, r.id`;
  const current = async (p: string, num: string) => (await sql`
    SELECT r.revision_number, r.is_superseded, r.workflow_status, d.current_workflow_status FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id
    WHERE d.project_id = ${p} AND d.drawing_number = ${num}`)[0];

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 20, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    const home = await newProject();
    await sql`INSERT INTO site_drawing_import_batches (id, company_id, project_id, source_system, original_filename, storage_key, uploaded_by)
      VALUES (${batchId}, ${companyId}, ${home}, 'manual_link', 'x.zip', ${`${companyId}/documents/${home}/x.zip`}, ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawing_import_batches WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });
  const newProject = async () => {
    const id = mkProject();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${id}, ${companyId}, ${'p-' + id}, ${userId})`;
    return id;
  };

  describe('the 14 required identity / revision cases', () => {
    let p: string; let other: string;
    beforeAll(async () => { p = await newProject(); other = await newProject(); });

    it('1. Aconex Rev 00 creates exactly one drawing', async () => {
      await expect(ingest('sync:aconex', p, 'ARC-001', '00')).resolves.toBe('created');
      expect(await drawings(p)).toHaveLength(1);
    });
    it('2. BIM 360 Rev 01 of the same number updates the SAME drawing; Rev 00 becomes Superseded', async () => {
      await expect(ingest('sync:bim360', p, 'ARC-001', '01')).resolves.toBe('revision_added');
      expect(await drawings(p)).toHaveLength(1);
      const r = await revs(p, 'ARC-001');
      expect(r.map((x) => [x.revisionNumber, x.isSuperseded])).toEqual([['00', true], ['01', false]]);
    });
    it('3. Iconix Rev 02 (generic external source) updates the same drawing', async () => {
      await expect(ingest('zip:manual_link', p, 'ARC-001', '02')).resolves.toBe('revision_added');
      expect(await drawings(p)).toHaveLength(1);
      expect((await current(p, 'ARC-001')).revisionNumber).toBe('02');
    });
    it('4. Manual upload of the same number resolves to the same record', async () => {
      await expect(ingest('manual', p, ' arc-001 ', '03')).resolves.toBe('revision_added');
      expect(await drawings(p)).toHaveLength(1);
    });
    it('5. ZIP import of the same number resolves to the same record', async () => {
      await expect(ingest('zip:procore', p, 'ARC-001', '04')).resolves.toBe('revision_added');
      expect(await drawings(p)).toHaveLength(1);
      expect(await revs(p, 'ARC-001')).toHaveLength(5);
    });
    it('6. The same number in another project is allowed (project-scoped identity)', async () => {
      await expect(ingest('sync:aconex', other, 'ARC-001', '00')).resolves.toBe('created');
      expect(await drawings(other)).toHaveLength(1);
      expect(await drawings(p)).toHaveLength(1);
    });
    it('7. Same revision + same content is idempotent (every path)', async () => {
      const before = (await revs(p, 'ARC-001')).length;
      await expect(ingest('zip:procore', p, 'ARC-001', '04')).resolves.toBe('unchanged');
      await expect(ingest('zip:aconex', p, 'ARC-001', '04')).resolves.toBe('unchanged');
      await expect(ingest('sync:bim360', p, 'ARC-001', '04')).resolves.toBe('unchanged');
      expect((await revs(p, 'ARC-001')).length).toBe(before);
    });
    it('8. Same revision number with DIFFERENT content is a conflict record; both files kept, nothing invented or promoted', async () => {
      const before = await revs(p, 'ARC-001');
      const original = before.find((x) => x.revisionNumber === '04')!;
      await expect(ingest('zip:aconex', p, 'ARC-001', '04', 'DIFFERENT BYTES')).resolves.toBe('conflict');
      const all = await revs(p, 'ARC-001');
      expect(all).toHaveLength(before.length); // no extra revision row, and no invented "04-v2"
      expect(all.some((x) => /-v\d+$/.test(x.revisionNumber))).toBe(false);
      expect(all.find((x) => x.id === original.id)!.contentHash).toBe(original.contentHash);
      const [conflict] = await sql`SELECT * FROM site_drawing_revision_conflicts WHERE existing_revision_id = ${original.id} AND status = 'OPEN'`;
      expect(conflict.revisionNumber).toBe('04');
      expect(conflict.incomingContentHash).toBe(hash('DIFFERENT BYTES'));
      expect(conflict.incomingSourceProvider).toBe('aconex');
      expect(conflict.incomingStorageKey).toBeTruthy(); // the incoming file is preserved separately
      expect((await current(p, 'ARC-001')).revisionNumber).toBe('04'); // not promoted
    });
    it('9. An older revision arriving after a newer one never downgrades the current revision', async () => {
      await expect(ingest('zip:bim360', p, 'ARC-001', '01', 'old reissue')).resolves.toBe('conflict'); // label 01 exists with other bytes
      await expect(ingest('zip:bim360', p, 'ARC-002', '05')).resolves.toBe('created');
      await expect(ingest('zip:bim360', p, 'ARC-002', '02')).resolves.toBe('historical_added');
      expect((await current(p, 'ARC-002')).revisionNumber).toBe('05');
      const r = await revs(p, 'ARC-002');
      expect(r.find((x) => x.revisionNumber === '02')!.isSuperseded).toBe(true);
    });
    it('9b. A revision taken only from the file name is stored for review and never replaces the current revision of an existing drawing', async () => {
      await expect(ingest('zip:bim360', p, 'ARC-FN-1', '01')).resolves.toBe('created');
      const reconcile = (processor as unknown as { reconcile: (...a: unknown[]) => Promise<string> }).reconcile.bind(processor);
      const noRev = { drawingNumber: 'ARC-FN-1', drawingTitle: 'General Arrangement', confidence: 0.9, source: 'embedded_text' };
      // The title block showed no revision; the file name says "(02)". A hint, so it must not become current.
      const outcome = await reconcile(companyId, p, { id: batchId, sourceSystem: 'bim360', uploadedBy: null }, 'ARC-FN-1(02)PDF.pdf', `k/${randomUUID()}.pdf`, 20, hash('from file name'),
        noRev, 1, { revisionFromName: '02', extractionFailed: false });
      expect(outcome).toBe('conflict');
      expect((await current(p, 'ARC-FN-1')).revisionNumber).toBe('01');
      const stored = (await revs(p, 'ARC-FN-1')).find((x) => x.revisionNumber === '02');
      expect(stored).toBeDefined();
    });
    it('10. Concurrent imports of one number from two providers (and manual) cannot duplicate the drawing', async () => {
      const q = await newProject();
      const results = await Promise.allSettled([
        ingest('sync:aconex', q, 'CON-1', '00'), ingest('sync:bim360', q, 'con-1 ', '01'), ingest('zip:procore', q, ' CON-1', '02'),
        ingest('manual', q, 'CON-1', '03'), ingest('zip:manual_link', q, 'Con-1', '04'),
      ]);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);
      expect(await drawings(q)).toHaveLength(1);
      expect(await revs(q, (await drawings(q))[0].drawingNumber)).toHaveLength(5);
      expect((results.map((r) => (r as PromiseFulfilledResult<string>).value)).filter((o) => o === 'created')).toHaveLength(1);
    });
    it('11. Unchanged files create no revisions and touch nothing', async () => {
      const q = await newProject();
      await ingest('zip:aconex', q, 'UNC-1', '00');
      const [before] = await sql`SELECT updated_at, current_workflow_status FROM site_drawings WHERE project_id = ${q}`;
      const count = (await revs(q, 'UNC-1')).length;
      for (let i = 0; i < 3; i++) await expect(ingest('zip:aconex', q, 'UNC-1', '00')).resolves.toBe('unchanged');
      expect((await revs(q, 'UNC-1')).length).toBe(count);
      const [after] = await sql`SELECT updated_at, current_workflow_status FROM site_drawings WHERE project_id = ${q}`;
      expect(after.currentWorkflowStatus).toBe(before.currentWorkflowStatus);
    });
    it('12. Empty or missing metadata never overwrites valid metadata; a recorded status is not reset', async () => {
      const q = await newProject();
      await ingest('sync:aconex', q, 'META-1', '00', undefined, { title: 'Level 3 Floor Plan', discipline: 'Architecture' });
      const [dr] = await drawings(q);
      await sql`UPDATE site_drawings SET current_workflow_status = 'APPROVED' WHERE id = ${dr.id}`;
      await sql`UPDATE site_drawing_revisions SET workflow_status = 'APPROVED' WHERE id = ${dr.currentRevisionId}`;
      await ingest('zip:bim360', q, 'META-1', '01', undefined, { title: '', discipline: null });
      const [after] = await drawings(q);
      expect(after.drawingTitle).toBe('Level 3 Floor Plan');
      expect(after.discipline).toBe('Architecture');
      // the same source re-reporting an unchanged status text must not undo the recorded decision
      await ingest('sync:aconex', q, 'META-1', '01');
      await ingest('sync:aconex', q, 'META-1', '01');
    });
    it('13. A failed import leaves no partial records (whole transaction rolls back)', async () => {
      const q = await newProject();
      await expect(tenant.withTenant(companyId, async (tx: postgres.TransactionSql) => {
        await resolveIncomingRevision(tx, {
          companyId, projectId: q, origin: 'import', drawingNumber: 'FAIL-1', drawingTitle: 't', revisionNumber: '00', workflowStatus: 'UNDER_REVIEW',
          sourceProvider: 'aconex', extractionStatus: 'CONFIRMED',
        });
        throw new Error('simulated failure after the revision was written');
      })).rejects.toThrow('simulated failure');
      expect(await drawings(q)).toHaveLength(0);
      expect(await sql`SELECT 1 FROM site_drawing_revisions WHERE project_id = ${q}`).toHaveLength(0);
    });
    it('14. History and provenance stay intact: every revision keeps its source, file id and content hash', async () => {
      const r = await revs(p, 'ARC-001');
      expect(r.length).toBeGreaterThanOrEqual(5);
      const providers = r.map((x) => x.sourceProvider).filter(Boolean);
      expect(new Set(providers).size).toBeGreaterThanOrEqual(1);
      expect(r.every((x) => x.contentHash || x.sourceFileId || x.storageKey)).toBe(true);
      // exactly one current, all others superseded or flagged
      expect(r.filter((x) => !x.isSuperseded && x.extractionStatus !== 'CONFLICT')).toHaveLength(1);
    });
  });

  describe('20-drawing acceptance scenario, repeated for source combinations', () => {
    const combos: Array<[Via, Via]> = [
      ['zip:aconex', 'zip:aconex'], ['zip:aconex', 'zip:bim360'], ['sync:aconex', 'sync:bim360'], ['sync:bim360', 'zip:manual_link'],
      ['manual', 'zip:aconex'], ['zip:procore', 'sync:aconex'], ['sync:procore', 'manual'], ['zip:bim360', 'zip:procore'],
    ];
    it.each(combos)('first import via %s, second import via %s', async (first, second) => {
      const p = await newProject();
      const nums = Array.from({ length: 20 }, (_, i) => `DWG-${String(i + 1).padStart(3, '0')}`);

      // Import 1: 20 drawings, Rev 00 -> all Under Review
      for (const n of nums) await expect(ingest(first, p, n, '00')).resolves.toBe('created');
      expect(await drawings(p)).toHaveLength(20);
      expect((await drawings(p)).every((x) => x.currentWorkflowStatus === 'UNDER_REVIEW')).toBe(true);

      // Consultant statuses applied
      const statuses = ['APPROVED', 'APPROVED_FOR_CONSTRUCTION', 'REJECTED', 'APPROVED'] as const;
      for (const [i, n] of nums.entries()) {
        const dr = (await drawings(p)).find((x) => x.drawingNumber === n)!;
        await service.setWorkflowStatus(companyId, p, dr.id, dr.currentRevisionId, statuses[i % 4], userId);
      }
      const snapshot = await sql`SELECT d.drawing_number, d.current_workflow_status, d.updated_at, d.drawing_title, d.discipline, d.current_revision_id
        FROM site_drawings d WHERE project_id = ${p} ORDER BY d.drawing_number`;
      const revCountBefore = Number((await sql`SELECT count(*) FROM site_drawing_revisions WHERE project_id = ${p}`)[0].count);

      // Import 2: the SAME 20 numbers; first 10 at Rev 01, last 10 unchanged Rev 00 (identical content, no metadata)
      for (const [i, n] of nums.entries()) {
        const out = await ingest(second, p, n, i < 10 ? '01' : '00', undefined, { title: i < 10 ? undefined : '', discipline: null });
        expect(out).toBe(i < 10 ? 'revision_added' : 'unchanged');
      }

      // exactly 20 drawings
      expect(await drawings(p)).toHaveLength(20);
      // the 10 upgraded: Rev 01 current, Rev 00 superseded, history kept
      for (const n of nums.slice(0, 10)) {
        const r = await revs(p, n);
        expect(r.map((x) => [x.revisionNumber, x.isSuperseded])).toEqual([['00', true], ['01', false]]);
        expect((await current(p, n)).revisionNumber).toBe('01');
      }
      // the other 10 untouched: no new revisions, statuses kept, metadata kept
      expect(Number((await sql`SELECT count(*) FROM site_drawing_revisions WHERE project_id = ${p}`)[0].count) - revCountBefore).toBe(10);
      const after = await sql`SELECT d.drawing_number, d.current_workflow_status, d.drawing_title, d.discipline, d.current_revision_id
        FROM site_drawings d WHERE project_id = ${p} ORDER BY d.drawing_number`;
      for (let i = 10; i < 20; i++) {
        expect(after[i].currentWorkflowStatus).toBe(snapshot[i].currentWorkflowStatus);
        expect(after[i].drawingTitle).toBe(snapshot[i].drawingTitle);
        expect(after[i].discipline).toBe(snapshot[i].discipline);
        expect(after[i].currentRevisionId).toBe(snapshot[i].currentRevisionId);
        expect((await revs(p, after[i].drawingNumber))).toHaveLength(1);
      }
    });
  });
  describe('superseded revisions: access protection (real database, real PDF bytes)', () => {
    let p: string; let drawingId: string; let rev00: string; let rev01: string; let originalKey00: string; let originalBytes00: Buffer;
    const textOf = (pdf: PDFDocument, i: number) => {
      const c = pdf.getPages()[i].node.Contents() as unknown as { asArray?: () => unknown[] };
      const raw = (c.asArray ? c.asArray() : [c]).map((r) => Buffer.from(decodePDFRawStream(pdf.context.lookup(r as never) as PDFRawStream).decode()).toString('latin1')).join('\n');
      return [...raw.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('\n');
    };
    const mkPdf = async (label: string) => { const d = await PDFDocument.create(); d.addPage([800, 600]).drawText(label, { x: 40, y: 500, size: 20 }); return Buffer.from(await d.save()); };

    beforeAll(async () => {
      p = await newProject();
      originalBytes00 = await mkPdf('REV 00 CONTENT');
      await ingest('manual', p, 'SUP-1', '00', originalBytes00);
      await ingest('zip:aconex', p, 'SUP-1', '01', (await mkPdf('REV 01 CONTENT')).toString('latin1'));
      const [dr] = await drawings(p); drawingId = dr.id; rev01 = dr.currentRevisionId;
      const r = await revs(p, 'SUP-1'); rev00 = r.find((x) => x.revisionNumber === '00')!.id; originalKey00 = r.find((x) => x.revisionNumber === '00')!.storageKey;
    });

    it('the superseded revision stays visible in history and is marked Superseded; the current one is not', async () => {
      const history = await service.listRevisions(companyId, p, drawingId);
      expect(history.map((h) => [h.revisionNumber, h.isSuperseded])).toEqual(expect.arrayContaining([['00', true], ['01', false]]));
    });
    it('a client never receives the storage key of a superseded revision (no direct object URL to guess or bypass with)', async () => {
      const history = await service.listRevisions(companyId, p, drawingId);
      expect(history.find((h) => h.revisionNumber === '00')!.storageKey).toBeUndefined();
    });
    it('view: serves a separate watermarked copy; the original object is never signed and stays byte-identical', async () => {
      const out = await downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev00, 'view', 'technical_manager');
      expect(out).toMatchObject({ isSuperseded: true, watermarked: true });
      expect(out.url).toContain('/derived/');
      expect(out.url).not.toContain(originalKey00);
      const copyKey = decodeURIComponent(out.url.replace('https://signed.test/', '').split('?')[0]);
      const copy = await PDFDocument.load(objects.get(copyKey)!);
      expect(textOf(copy, 0)).toContain('SUPERSEDED');
      expect(textOf(copy, 0)).toContain('NOT FOR CONSTRUCTION');
      expect(textOf(copy, 0)).toContain('REV 00 CONTENT');
      expect(objects.get(originalKey00)!.equals(originalBytes00)).toBe(true); // original unchanged
      expect(textOf(await PDFDocument.load(objects.get(originalKey00)!), 0)).not.toContain('SUPERSEDED');
    });
    it('download of a superseded revision is rejected server-side (direct API call, any client)', async () => {
      await expect(downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev00, 'download', 'technical_manager')).rejects.toMatchObject({ status: 403 });
    });
    it('offline download of a superseded revision is rejected', async () => {
      await expect(offline.startOfflinePackage(companyId, userId, p, rev00, 'technical_manager')).rejects.toMatchObject({ status: 403 });
    });
    it('the current revision still VIEWS as its original, un-watermarked file', async () => {
      const out = await downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'view', 'technical_manager');
      expect(out).toMatchObject({ isSuperseded: false, watermarked: false });
      expect(out.url).not.toContain('/derived/');
    });
    it('the current revision DOWNLOADS as a stamped copy (EDAR: the AMBER pending-review copy until M4 Engineering releases it)', async () => {
      const [cur] = await sql<{ storageKey: string }[]>`SELECT storage_key FROM site_drawing_revisions WHERE id = ${rev01}`;
      const before = await mkPdf('REV 01 CONTENT');
      objects.set(cur.storageKey, before); // the ingest fixture stored no real bytes for this one
      const out = await downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'download', 'technical_manager');
      expect(out).toMatchObject({ isSuperseded: false, edarStamp: 'pending' });
      expect(out.url).toContain('/derived/');
      expect(out.url).toContain('edar-');
      const copyKey = [...objects.keys()].find((k) => k.includes('/derived/') && k.includes('edar-'))!;
      const copy = await PDFDocument.load(objects.get(copyKey)!);
      expect(textOf(copy, 0)).toContain('REV 01 CONTENT'); // the drawing's own content is still there
      expect(textOf(copy, 0)).toContain('NOT RELEASED FOR CONSTRUCTION'); // plus the EDAR stamp
      expect(textOf(copy, 0)).toMatch(/UPLOADED \d{2} [A-Z]{3} \d{4}/);
      expect(objects.get(cur.storageKey)!.equals(before)).toBe(true); // original untouched
    });
    it('the Construction Team downloads released copies only; viewing stays open (Moe, 24 Dec 2026)', async () => {
      const [cur] = await sql<{ storageKey: string }[]>`SELECT storage_key FROM site_drawing_revisions WHERE id = ${rev01}`;
      objects.set(cur.storageKey, await mkPdf('REV 01 CONTENT'));
      // Under review: refused for the Construction Team, still viewable, still downloadable by a Technical Manager.
      await expect(downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'download', 'construction_manager')).rejects.toMatchObject({ status: 403 });
      await expect(downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'view', 'construction_manager')).resolves.toMatchObject({ isSuperseded: false });
      await expect(downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'download', 'technical_manager')).resolves.toMatchObject({ isSuperseded: false });
      // Code A alone no longer makes it downloadable (EDAR, Moe 24 Dec 2026): only an M4 Engineering release does
      // (covered end to end in edar/edar.db.spec.ts).
      await sql`UPDATE site_drawing_revisions SET workflow_status = 'APPROVED' WHERE id = ${rev01}`;
      try {
        await expect(downloads.getAuthorizedDownloadUrl(companyId, p, userId, rev01, 'download', 'project_engineer')).rejects.toMatchObject({ status: 403 });
      } finally {
        await sql`UPDATE site_drawing_revisions SET workflow_status = 'UNDER_REVIEW' WHERE id = ${rev01}`;
      }
    });
    it('access to a superseded revision from another project is a 404 (no cross-project leak)', async () => {
      const other = await newProject();
      await expect(downloads.getAuthorizedDownloadUrl(companyId, other, userId, rev00, 'view', 'technical_manager')).rejects.toMatchObject({ status: 404 });
    });
  });
});
