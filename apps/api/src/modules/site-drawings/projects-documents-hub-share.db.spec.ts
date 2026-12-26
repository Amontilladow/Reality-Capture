import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import type { Actor, DocumentCategory } from '@engineeringos/types';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';
import { ProjectContractorsService } from '../project-contractors/project-contractors.service';
import { QrLinksService } from '../qr-links/qr-links.service';

// Projects Documents Hub, Phase 3, against a real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
// For every category, end to end through the real services: a Share Link / QR code is made, opened without signing in
// (public), shows the right category, number and contractor, and serves the CURRENT revision with the status stamp
// burned in. Only a Site Drawing is ever stamped APPROVED FOR CONSTRUCTION; the in-app download stamp follows the same
// rule, and a superseded document is watermarked NOT FOR USE (a superseded drawing keeps NOT FOR CONSTRUCTION).
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

// Every text drawn by pdf-lib with a standard font is a hex string in the page content; read it back as letters.
async function pageTexts(pdf: Buffer): Promise<string> {
  const doc = await PDFDocument.load(pdf);
  const out: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray
      ? [...Array(contents.size()).keys()].map((i) => contents.lookup(i, PDFRawStream) as PDFRawStream)
      : [contents as unknown as PDFRawStream];
    for (const s of streams) {
      const raw = Buffer.from(decodePDFRawStream(s).decode()).toString('latin1');
      for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(Buffer.from(m[1], 'hex').toString('latin1'));
    }
  }
  return out.join(' | ');
}

d('Projects Documents Hub: share links, QR codes and stamps for every category (real database)', () => {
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
  const drawings = new SiteDrawingsService(db, storage, {} as never, { create: async () => undefined } as never, {} as never);
  const downloads = new SiteDrawingDownloadsService(db, storage, {} as never);
  const contractors = new ProjectContractorsService(db);
  const access = { hasAllProjectsAccess: () => true, canAccessProject: async () => true } as never;
  const qr = new QrLinksService(db, access, storage, drawings, downloads);
  const manager: Actor = { id: userId, companyId, companyRole: 'company_admin' as Actor['companyRole'] };
  let main: string; let sub: string;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'s-' + companyId}, ${'s-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@s.co'}, 'Sara', 'Ali')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Share', ${userId})`;
    main = (await contractors.create(companyId, projectId, userId, 'main_contractor', 'Al Bahar MC')).id;
    sub = (await contractors.create(companyId, projectId, userId, 'subcontractor', 'M4 MEP')).id;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM qr_share_links WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM project_contractors WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  const pdf = async (label: string) => {
    const doc = await PDFDocument.create();
    doc.addPage([842, 595]).drawText(label, { x: 300, y: 300, size: 12 });
    return Buffer.from(await doc.save());
  };
  const storeFile = async (label: string) => {
    const key = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
    objects.set(key, await pdf(label));
    return key;
  };

  const cases: { category: DocumentCategory; number: string; extra: Record<string, unknown>; contractor: string | null; status: 'APPROVED' | 'APPROVED_WITH_COMMENTS' }[] = [
    { category: 'SITE_DRAWING', number: 'P1-SD-ST-000101', extra: {}, contractor: null, status: 'APPROVED' },
    { category: 'MAIN_CONTRACTOR_MATERIAL', number: 'MAT-MC-01', extra: { contractorId: 'main', discipline: 'Civil' }, contractor: 'Al Bahar MC', status: 'APPROVED' },
    { category: 'SUBCONTRACTOR_MATERIAL', number: 'MAT-SC-01', extra: { contractorId: 'sub', discipline: 'MEP' }, contractor: 'M4 MEP', status: 'APPROVED_WITH_COMMENTS' },
    { category: 'MAIN_CONTRACTOR_CALCULATION', number: 'CAL-MC-01', extra: { contractorId: 'main', discipline: 'Structural' }, contractor: 'Al Bahar MC', status: 'APPROVED' },
    { category: 'SUBCONTRACTOR_CALCULATION', number: 'CAL-SC-01', extra: { contractorId: 'sub', discipline: 'MEP' }, contractor: 'M4 MEP', status: 'APPROVED' },
    { category: 'METHOD_STATEMENT', number: 'MS-01', extra: { contractorId: 'sub', submissionType: 'subcontractor', discipline: 'Civil' }, contractor: 'M4 MEP', status: 'APPROVED' },
  ];

  it.each(cases)('$category: share link and QR open the current revision with the right stamp and wording', async ({ category, number, extra, contractor, status }) => {
    const contractorId = extra.contractorId === 'main' ? main : extra.contractorId === 'sub' ? sub : undefined;
    const scope = category === 'SITE_DRAWING' ? {} : { ...extra, documentCategory: category, contractorId };
    const doc = await drawings.registerDrawing(companyId, projectId, userId, {
      drawingNumber: number, drawingTitle: `Doc ${number}`, revisionNumber: 'A', workflowStatus: status, storageKey: await storeFile(`${number} A`), ...scope,
    } as never);
    const isDrawing = category === 'SITE_DRAWING';

    // A public link (anyone with the address or the QR code) made the normal way.
    const link = await qr.create(manager, { entityType: 'site_drawing', entityId: doc.id, projectId, accessMode: 'public', expiresInDays: 7 } as never);
    const opened = await qr.open(link.token, null);
    if (opened.requiresLogin) throw new Error('a public link must open without signing in');
    expect(opened.info).toMatchObject({ kind: 'site_drawing', documentCategory: category, drawingNumber: number, revision: 'A', contractorName: contractor });
    expect(opened.info.statusLabel).toBe(status === 'APPROVED' ? 'Code A: Approved' : 'Code B: Approved with comments');

    // The file served through the link carries the stamp; "for construction" only ever on a Site Drawing.
    const served = await qr.file(link.token, null);
    const text = await pageTexts(served.bytes!);
    if (isDrawing) {
      // EDAR: a consultant-approved Site Drawing not yet released by M4 Engineering is served only as the AMBER copy.
      expect(opened.info).toMatchObject({ releasedForConstruction: false, m4ReleaseStatus: 'PENDING_REVIEW' });
      expect(text).toContain('NOT RELEASED FOR CONSTRUCTION');
      expect(text.includes('APPROVED')).toBe(false);
    } else {
      expect(text).toContain('APPROVED');
      expect(text.includes('FOR CONSTRUCTION')).toBe(false);
    }
    if (!isDrawing && status === 'APPROVED_WITH_COMMENTS') expect(text).toContain('WITH COMMENTS');

    // A new revision: the same link (and QR code) now serves revision B and says it moved on.
    await drawings.addRevision(companyId, projectId, doc.id, userId, {
      revisionNumber: 'B', workflowStatus: 'UNDER_REVIEW', storageKey: await storeFile(`${number} B`), ...(isDrawing ? {} : { discipline: extra.discipline }),
    } as never);
    const reopened = await qr.open(link.token, null);
    if (reopened.requiresLogin) throw new Error('unexpected');
    expect(reopened.info).toMatchObject({ revision: 'B', scannedRevision: 'A', outOfDate: true });
    expect(await pageTexts((await qr.file(link.token, null)).bytes!)).toContain(isDrawing ? 'PENDING REVIEW' : 'UNDER REVIEW');

    // In the app: the download copy of the current revision and the watermarked view of the superseded one.
    const current = await drawings.getDrawing(companyId, projectId, doc.id);
    const revs = await sql<{ id: string; revisionNumber: string }[]>`SELECT id, revision_number FROM site_drawing_revisions WHERE drawing_id = ${doc.id}`;
    const revA = revs.find((r) => r.revisionNumber === 'A')!;
    await drawings.setWorkflowStatus(companyId, projectId, doc.id, current.currentRevision!.id, 'APPROVED', userId);
    const download = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, current.currentRevision!.id, 'download');
    expect(download.url).toContain(isDrawing ? '-pending.pdf' : '-code-a-approved-');
    const downloaded = await pageTexts(objects.get(download.url.replace('https://signed.test/', ''))!);
    expect(downloaded.includes('NOT RELEASED FOR CONSTRUCTION')).toBe(isDrawing);

    const superseded = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, revA.id, 'view');
    expect(superseded.watermarked).toBe(true);
    const watermark = await pageTexts(objects.get(superseded.url.replace('https://signed.test/', ''))!);
    expect(watermark).toContain(isDrawing ? 'NOT FOR CONSTRUCTION' : 'NOT FOR USE');
    expect(watermark.includes('NOT FOR CONSTRUCTION')).toBe(isDrawing);
  });
});
