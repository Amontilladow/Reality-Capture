import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Actor } from '@engineeringos/types';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';
import { SiteDrawingWatchersService } from './site-drawing-watchers.service';
import { SiteDrawingImportService } from './import/site-drawing-import.service';
import { SiteDrawingImportProcessor } from './import/site-drawing-import.processor';
import { ProjectContractorsService } from '../project-contractors/project-contractors.service';
import { QrLinksService } from '../qr-links/qr-links.service';
import { CommandCenterService } from '../workspace/command-center.service';

// Projects Documents Hub, the last three items, against a real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL.
// 1. A ZIP package imported into a category files every document there, under the contractor and discipline chosen
//    for the package, read from the batch row (migration 132), so a retried job lands in the same place.
// 2. A document moved to another contractor keeps its id, revisions and share link, and the move is audited; the move
//    is refused on a number clash, a deactivated contractor, the wrong party type and a Site Drawing.
// 3. A document under review is listed on the project's attention list with its category.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Projects Documents Hub: package import per category, contractor move, attention list (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID();
  const begin = <T>(company: string | null, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => {
      if (company) await tx`SELECT set_config('app.current_company_id', ${company}, true)`;
      else await tx`SELECT set_config('app.system_bypass', 'true', true)`;
      return fn(tx as unknown as postgres.TransactionSql);
    }) as Promise<T>;
  const db = {
    withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) => begin(company, fn),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) => begin(null, fn),
  } as never;
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? null, download: async (k: string) => objects.get(k) ?? Buffer.from(''),
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async () => undefined, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const queued: unknown[] = [];
  const queue = { add: async (_n: string, data: unknown) => { queued.push(data); } } as never;
  const drawings = new SiteDrawingsService(db, storage, {} as never, {} as never);
  const imports = new SiteDrawingImportService(db, storage, queue);
  const processor = new SiteDrawingImportProcessor(db, storage, {} as never, drawings, new SiteDrawingWatchersService(db, { create: async () => undefined } as never));
  const contractors = new ProjectContractorsService(db);
  const access = { hasAllProjectsAccess: () => true, canAccessProject: async () => true } as never;
  const qr = new QrLinksService(db, access, storage, drawings, new SiteDrawingDownloadsService(db, storage, {} as never));
  const commandCenter = new CommandCenterService(db, { resolveTimeZone: async () => 'Asia/Dubai' } as never);
  const manager: Actor = { id: userId, companyId, companyRole: 'company_admin' as Actor['companyRole'] };
  let mainA: string; let mainB: string; let sub: string;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'r-' + companyId}, ${'r-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@r.co'}, 'Sara', 'Ali')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Remaining', ${userId})`;
    mainA = (await contractors.create(companyId, projectId, userId, 'main_contractor', 'Al Bahar MC')).id;
    mainB = (await contractors.create(companyId, projectId, userId, 'main_contractor', 'Bin Omran MC')).id;
    sub = (await contractors.create(companyId, projectId, userId, 'subcontractor', 'M4 MEP')).id;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM qr_share_links WHERE company_id = ${companyId}`;
      await sql`UPDATE site_drawing_revisions SET import_batch_id = NULL WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawing_import_batches WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM audit_log WHERE company_id = ${companyId}`;
      await sql`DELETE FROM project_contractors WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  const storeFile = (label: string) => {
    const key = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
    objects.set(key, Buffer.from(`%PDF-1.4 ${label}`));
    return key;
  };
  const register = (number: string, extra: Record<string, unknown>) => drawings.registerDrawing(companyId, projectId, userId, {
    drawingNumber: number, drawingTitle: `Doc ${number}`, revisionNumber: 'A', workflowStatus: 'UNDER_REVIEW', storageKey: storeFile(number), ...extra,
  } as never);

  describe('1. ZIP import per category', () => {
    it('stores the scope on the batch, and the worker files the document in that category under that contractor', async () => {
      const batch = await imports.createBatch(companyId, projectId, userId, {
        storageKey: storeFile('pkg'), originalFilename: 'ms.zip', sourceSystem: 'internal',
        documentCategory: 'METHOD_STATEMENT', contractorId: sub, submissionType: 'subcontractor', discipline: 'mep',
      });
      expect(batch).toMatchObject({ documentCategory: 'METHOD_STATEMENT', contractorId: sub, discipline: 'MEP' });
      // The job carries only ids: the scope is read back from the batch row by the worker.
      expect(queued.at(-1)).toEqual({ batchId: batch.id, companyId, projectId });

      const row = await (processor as never as { getBatch: (c: string, b: string) => Promise<unknown> }).getBatch(companyId, batch.id);
      const outcome = await (processor as never as { reconcile: (...a: unknown[]) => Promise<string> }).reconcile(
        companyId, projectId, row, 'MS-IMP-01.pdf', storeFile('ms-imp'), 10, randomUUID(), { drawingNumber: 'MS-IMP-01', drawingTitle: 'Chiller lifting', revisionNumber: 'A', discipline: 'Structural', confidence: 0.9 }, 1,
      );
      expect(outcome).toBe('created');
      const [doc] = await sql`SELECT document_category, contractor_id, submission_type, discipline, current_workflow_status::text AS status FROM site_drawings WHERE company_id = ${companyId} AND drawing_number = 'MS-IMP-01'`;
      // The package's discipline wins over the title block's: the person chose where these documents are filed.
      expect(doc).toMatchObject({ documentCategory: 'METHOD_STATEMENT', contractorId: sub, submissionType: 'subcontractor', discipline: 'MEP', status: 'UNDER_REVIEW' });
    });

    it('a Site Drawings package is unchanged: no contractor, default category', async () => {
      const batch = await imports.createBatch(companyId, projectId, userId, { storageKey: storeFile('dwg'), originalFilename: 'dwg.zip', sourceSystem: 'internal' });
      expect(batch).toMatchObject({ documentCategory: 'SITE_DRAWING' });
      expect(batch.contractorId).toBeUndefined();
    });

    it('refuses a wrong scope before anything is stored, and the database refuses one written past the service', async () => {
      await expect(imports.createBatch(companyId, projectId, userId, {
        storageKey: storeFile('x'), originalFilename: 'x.zip', sourceSystem: 'internal', documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: sub, discipline: 'Civil',
      })).rejects.toBeInstanceOf(BadRequestException);
      await expect(imports.createBatch(companyId, projectId, userId, {
        storageKey: storeFile('y'), originalFilename: 'y.zip', sourceSystem: 'internal', contractorId: mainA,
      })).rejects.toBeInstanceOf(BadRequestException);
      await expect(sql`INSERT INTO site_drawing_import_batches (company_id, project_id, source_system, original_filename, storage_key, uploaded_by, document_category)
        VALUES (${companyId}, ${projectId}, 'internal', 'z.zip', 'k', ${userId}, 'METHOD_STATEMENT')`).rejects.toThrow(/contractor_by_category/);
      await expect(sql`INSERT INTO site_drawing_import_batches (company_id, project_id, source_system, original_filename, storage_key, uploaded_by, document_category, contractor_id, submission_type, discipline)
        VALUES (${companyId}, ${projectId}, 'internal', 'z.zip', 'k', ${userId}, 'MAIN_CONTRACTOR_MATERIAL', ${sub}, 'main_contractor', 'Civil')`).rejects.toThrow(/contractor_fk/);
    });
  });

  describe('2. Moving a document to another contractor', () => {
    it('keeps the id, revisions and share link, shows the new contractor, and writes the audit log', async () => {
      const doc = await register('MAT-MOVE-01', { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: mainA, discipline: 'Civil' });
      await drawings.addRevision(companyId, projectId, doc.id, userId, { revisionNumber: 'B', workflowStatus: 'UNDER_REVIEW', storageKey: storeFile('b'), discipline: 'Civil' } as never);
      const link = await qr.create(manager, { entityType: 'site_drawing', entityId: doc.id, projectId, accessMode: 'public', expiresInDays: 7 } as never);

      const moved = await drawings.changeDocumentContractor(companyId, projectId, doc.id, userId, { contractorId: mainB });
      expect(moved).toMatchObject({ id: doc.id, drawingNumber: 'MAT-MOVE-01', contractorId: mainB, contractorName: 'Bin Omran MC' });
      const revs = await sql`SELECT revision_number FROM site_drawing_revisions WHERE drawing_id = ${doc.id} ORDER BY revision_number`;
      expect(revs.map((r) => r.revisionNumber)).toEqual(['A', 'B']);
      const opened = await qr.open(link.token, null);
      if (opened.requiresLogin) throw new Error('a public link must still open');
      expect(opened.info).toMatchObject({ drawingNumber: 'MAT-MOVE-01', revision: 'B', contractorName: 'Bin Omran MC' });
      const [audit] = await sql`SELECT action, changes FROM audit_log WHERE company_id = ${companyId} AND resource_id = ${doc.id} AND action = 'site_drawing.contractor_changed'`;
      expect(audit.changes).toMatchObject({ contractorId: { from: mainA, to: mainB } });
    });

    it('refuses a number clash, a deactivated contractor, the wrong party and a Site Drawing; nothing changes', async () => {
      const a = await register('MAT-CLASH-01', { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: mainA, discipline: 'MEP' });
      await register('MAT-CLASH-01', { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: mainB, discipline: 'MEP' });
      await expect(drawings.changeDocumentContractor(companyId, projectId, a.id, userId, { contractorId: mainB })).rejects.toBeInstanceOf(ConflictException);
      await expect(drawings.changeDocumentContractor(companyId, projectId, a.id, userId, { contractorId: sub })).rejects.toBeInstanceOf(BadRequestException);

      const retired = (await contractors.create(companyId, projectId, userId, 'main_contractor', 'Old MC')).id;
      await contractors.setActive(companyId, projectId, retired, userId, false);
      await expect(drawings.changeDocumentContractor(companyId, projectId, a.id, userId, { contractorId: retired })).rejects.toBeInstanceOf(BadRequestException);

      const [still] = await sql`SELECT contractor_id FROM site_drawings WHERE id = ${a.id}`;
      expect(still.contractorId).toBe(mainA);

      const drawing = await register('P1-SD-ST-MOVE', {});
      await expect(drawings.changeDocumentContractor(companyId, projectId, drawing.id, userId, { contractorId: mainA })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('moves a Method Statement between submission types when asked', async () => {
      const ms = await register('MS-MOVE-01', { documentCategory: 'METHOD_STATEMENT', contractorId: sub, submissionType: 'subcontractor', discipline: 'MEP' });
      const moved = await drawings.changeDocumentContractor(companyId, projectId, ms.id, userId, { contractorId: mainA, submissionType: 'main_contractor' });
      expect(moved).toMatchObject({ contractorId: mainA, submissionType: 'main_contractor' });
    });
  });

  describe('3. Attention list', () => {
    it('lists a document under review with its category, and keeps the drawing KPIs to drawings', async () => {
      await register('CAL-ATT-01', { documentCategory: 'MAIN_CONTRACTOR_CALCULATION', contractorId: mainA, discipline: 'Structural' });
      const summary = await commandCenter.summary(companyId, userId, projectId) as unknown as {
        attention: { items: { type: string; reference: string; recordType: string | null; label: string }[] };
      };
      const item = summary.attention.items.find((i) => i.reference === 'CAL-ATT-01');
      expect(item).toMatchObject({ type: 'drawing', recordType: 'MAIN_CONTRACTOR_CALCULATION', label: 'Main Contractor Calculations: awaiting review' });
      const drawingItem = summary.attention.items.find((i) => i.reference === 'P1-SD-ST-MOVE');
      expect(drawingItem).toMatchObject({ recordType: null, label: 'Awaiting review' });
    });
  });
});
