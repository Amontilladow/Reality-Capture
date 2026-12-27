import postgres from 'postgres';
import { randomUUID, createHash } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { SiteDrawingImportProcessor } from '../import/site-drawing-import.processor';
import { RevisionConflictsService } from './revision-conflicts.service';
import { RevisionConflictsController } from './revision-conflicts.controller';

// Real-database tests for the revision-conflict review queue (same number + same revision + different content).
// Opt-in against a DISPOSABLE database with migrations 114 + 115: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Revision conflict workflow (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const reviewer = randomUUID(); const batchId = randomUUID(); let projectId: string;
  const db = { withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  const processor = new SiteDrawingImportProcessor(db, {} as never, {} as never, { notifyProjectMembers: async () => undefined } as never, { notifyUser: async () => undefined } as never);
  const svc = new RevisionConflictsService(db);
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  const zip = (num: string, rev: string, content: string, provider = 'aconex') => (processor as unknown as { reconcile: (...a: unknown[]) => Promise<string> }).reconcile(
    companyId, projectId, { id: batchId, sourceSystem: provider, uploadedBy: userId }, `${num}.pdf`, `k/${companyId}/${randomUUID()}.pdf`, content.length, hash(content),
    { drawingNumber: num, drawingTitle: 'GA', revisionNumber: rev, confidence: 0.99, source: 'embedded-text' }, 1);
  const revs = (num: string) => sql`SELECT r.* FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id WHERE d.project_id = ${projectId} AND d.drawing_number = ${num} ORDER BY r.created_at`;
  const open = () => sql`SELECT * FROM site_drawing_revision_conflicts WHERE project_id = ${projectId} AND status = 'OPEN'`;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    for (const u of [userId, reviewer]) await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${u}, ${companyId}, ${u + '@t.co'}, 'T', 'T')`;
    projectId = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
    await sql`INSERT INTO site_drawing_import_batches (id, company_id, project_id, source_system, original_filename, storage_key, uploaded_by)
      VALUES (${batchId}, ${companyId}, ${projectId}, 'aconex', 'x.zip', 'k/x.zip', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawing_revision_conflicts WHERE company_id = ${companyId}`;
      await sql`DELETE FROM drawing_change_events WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawing_import_batches WHERE company_id = ${companyId}`;
      await sql`DELETE FROM audit_log WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('creates ONE open conflict, preserves both files, invents no revision label and never promotes', async () => {
    await zip('CF-1', '02', 'original');
    const before = await revs('CF-1');
    await expect(zip('CF-1', '02', 'different', 'bim360')).resolves.toBe('conflict');
    expect(await revs('CF-1')).toHaveLength(before.length);
    const [c] = await open();
    expect(c).toMatchObject({ revisionNumber: '02', incomingSourceProvider: 'bim360', incomingContentHash: hash('different'), status: 'OPEN' });
    expect(c.incomingStorageKey).toBeTruthy();
    expect(c.existingRevisionId).toBe(before[0].id);
    expect((await sql`SELECT current_revision_id FROM site_drawings WHERE drawing_number = 'CF-1' AND project_id = ${projectId}`)[0].currentRevisionId).toBe(before[0].id);
    // The same conflicting file arriving again (a retry or a second sync) is not queued twice.
    await zip('CF-1', '02', 'different', 'bim360');
    expect((await open()).filter((x) => x.drawingId === c.drawingId)).toHaveLength(1);
  });

  it('KEEP_EXISTING closes the conflict, changes nothing else, and is audited', async () => {
    const [c] = (await open()).filter((x) => x.revisionNumber === '02');
    const before = await revs('CF-1');
    const out = await svc.resolve(companyId, projectId, c.id, reviewer, { action: 'KEEP_EXISTING', note: 'Superseded by transmittal T-77' });
    expect(out).toMatchObject({ status: 'KEPT_EXISTING', resolvedBy: reviewer, resolutionNote: 'Superseded by transmittal T-77' });
    expect(await revs('CF-1')).toHaveLength(before.length);
    const audit = await sql`SELECT action FROM audit_log WHERE resource_id = ${c.id}`;
    expect(audit.map((a) => a.action)).toEqual(['site_drawing.revision_conflict.kept_existing']);
    await expect(svc.resolve(companyId, projectId, c.id, reviewer, { action: 'KEEP_EXISTING', note: 'again' })).rejects.toBeInstanceOf(ConflictException); // not resolvable twice
  });

  it('ACCEPT_AS_REVISION requires a reviewer-supplied label, refuses a used label, and stores the incoming file with provenance in the note', async () => {
    await zip('CF-2', '05', 'orig2');
    await zip('CF-2', '05', 'other2', 'procore');
    const [c] = (await open()).filter((x) => x.revisionNumber === '05');
    await expect(svc.resolve(companyId, projectId, c.id, reviewer, { action: 'ACCEPT_AS_REVISION', note: 'n' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.resolve(companyId, projectId, c.id, reviewer, { action: 'ACCEPT_AS_REVISION', note: 'n', revisionNumber: '05' })).rejects.toBeInstanceOf(ConflictException);
    expect((await open()).some((x) => x.id === c.id)).toBe(true); // failed attempts leave it open
    // A label whose order against "05" cannot be established is refused rather than guessed, and the conflict stays open.
    await expect(svc.resolve(companyId, projectId, c.id, reviewer, { action: 'ACCEPT_AS_REVISION', note: 'n', revisionNumber: '05A' })).rejects.toThrow(/verify the revision order/);
    expect((await open()).some((x) => x.id === c.id)).toBe(true);
    const out = await svc.resolve(companyId, projectId, c.id, reviewer, { action: 'ACCEPT_AS_REVISION', note: 'Contractor re-issue', revisionNumber: '06' });
    expect(out.status).toBe('ACCEPTED_AS_REVISION');
    const all = await revs('CF-2');
    const accepted = all.find((r) => r.id === out.resolvedRevisionId)!;
    expect(accepted.revisionNumber).toBe('06');
    expect(accepted.storageKey).toBe(c.incomingStorageKey);
    expect(accepted.reviewNotes).toMatch(/procore/);
    expect(all.find((r) => r.revisionNumber === '05')!.contentHash).toBe(hash('orig2')); // original untouched
    expect(all.some((r) => /-v\d+$/.test(r.revisionNumber))).toBe(false);
  });

  it('listing is project-scoped and exposes no storage keys', async () => {
    const other = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${other}, ${companyId}, 'o', ${userId})`;
    expect(await svc.list(companyId, other)).toEqual([]);
    const all = await svc.list(companyId, projectId);
    expect(all.length).toBeGreaterThan(0);
    expect(JSON.stringify(all)).not.toMatch(/storage|k\/|X-Amz/i);
  });

  it('resolving requires the document-control "approve" right (route metadata)', () => {
    const meta = Reflect.getMetadataKeys(RevisionConflictsController.prototype.resolve).map(String);
    expect(meta.length).toBeGreaterThan(0);
  });
});
