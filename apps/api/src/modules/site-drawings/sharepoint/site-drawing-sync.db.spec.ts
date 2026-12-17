import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingSyncService } from './site-drawing-sync.service';
import { SiteDrawingsService } from '../site-drawings.service';
import type { DiscoveredDrawing } from '../adapters/drawing-source-adapter.interface';

// Real-database integration tests for the sync service's interaction with the
// "a drawing number is unique per project, regardless of revision" rule.
// Opt-in, same as drawing-number.db.spec.ts: set DRAWING_DB_TEST_URL to a
// DISPOSABLE Postgres with every migration applied. Skipped when unset.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Drawing sync vs. drawing number uniqueness (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID();
  const projectA = randomUUID(); const projectB = randomUUID();

  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx); }) } as never;
  const registry = { resolve: () => ({ mapStatus: undefined }) } as never;
  const sync = new SiteDrawingSyncService(db, registry, { notifyProjectMembers: async () => undefined } as never);
  const manual = new SiteDrawingsService(db, { getObjectSize: async () => 1, deleteIfExists: async () => undefined } as never, {} as never, { create: async () => undefined } as never, {} as never);

  type Provider = 'sharepoint' | 'procore';
  const reconcile = (projectId: string, provider: Provider, over: Partial<DiscoveredDrawing>) =>
    (sync as unknown as { reconcileDrawing: (...a: unknown[]) => Promise<string> }).reconcileDrawing(
      companyId, projectId, provider,
      { sourceFileId: randomUUID(), drawingNumber: 'A-001', drawingTitle: 'Ground Floor Plan', revisionNumber: '00', ...over });
  const drawings = async (projectId: string) => sql<{ id: string; drawingNumber: string }[]>`SELECT id, drawing_number FROM site_drawings WHERE project_id = ${projectId} ORDER BY created_at`;
  const revisions = async (drawingId: string) => sql<{ revisionNumber: string; extractionStatus: string | null; isSuperseded: boolean }[]>`
    SELECT revision_number, extraction_status, is_superseded FROM site_drawing_revisions WHERE drawing_id = ${drawingId} ORDER BY created_at`;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 20 });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    for (const p of [projectA, projectB]) await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${companyId}, ${'p-' + p}, ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('1. UPDATES an already-tracked source file in place: re-sync creates no second drawing, a new revision of the same file supersedes the old one on the same record', async () => {
    const fileId = randomUUID();
    expect(await reconcile(projectA, 'sharepoint', { sourceFileId: fileId, drawingNumber: 'S-100' })).toBe('created');
    expect(await reconcile(projectA, 'sharepoint', { sourceFileId: fileId, drawingNumber: 'S-100', drawingTitle: 'Renamed at source' })).toBe('unchanged');
    expect(await reconcile(projectA, 'sharepoint', { sourceFileId: fileId, drawingNumber: 'S-100', revisionNumber: '01' })).toBe('revision_added');
    const rows = (await drawings(projectA)).filter((r) => r.drawingNumber === 'S-100');
    expect(rows).toHaveLength(1);
    const revs = await revisions(rows[0].id);
    expect(revs.map((r) => r.revisionNumber)).toEqual(['00', '01']);
    expect(revs[0].isSuperseded).toBe(true);
  });

  it('2. ATTACHES a new source file with an existing number (any case/whitespace) to the existing drawing; never creates a second drawing record', async () => {
    await reconcile(projectA, 'sharepoint', { drawingNumber: 'M-200' });
    const before = (await drawings(projectA)).length;
    expect(await reconcile(projectA, 'procore', { drawingNumber: '  m-200 ', revisionNumber: '01' })).toBe('revision_added');
    expect(await reconcile(projectA, 'procore', { drawingNumber: 'M-200', revisionNumber: '02', drawingTitle: 'Totally different title' })).toBe('conflict');
    const rows = (await drawings(projectA)).filter((r) => r.drawingNumber.trim().toLowerCase() === 'm-200');
    expect(rows).toHaveLength(1);
    expect((await drawings(projectA)).length).toBe(before);
    expect((await revisions(rows[0].id)).map((r) => r.revisionNumber).sort()).toEqual(['00', '01', '02']);
  });

  it('3. sync of a number already registered by a MANUAL upload attaches to that drawing (no duplicate), and a later manual upload of the same number joins the same drawing', async () => {
    await manual.registerDrawing(companyId, projectA, userId, {
      drawingNumber: 'E-300', drawingTitle: 'Ground Floor Plan', revisionNumber: '00', workflowStatus: 'UNDER_REVIEW',
      storageKey: `${companyId}/documents/${projectA}/${randomUUID()}.pdf`,
    } as never);
    expect(await reconcile(projectA, 'sharepoint', { drawingNumber: 'E-300', revisionNumber: '01' })).toBe('revision_added');
    expect((await drawings(projectA)).filter((r) => r.drawingNumber === 'E-300')).toHaveLength(1);
    const joined = await manual.registerDrawing(companyId, projectA, userId, {
      drawingNumber: 'E-300', drawingTitle: 'Ground Floor Plan', revisionNumber: '02', workflowStatus: 'UNDER_REVIEW',
      storageKey: `${companyId}/documents/${projectA}/${randomUUID()}.pdf`,
    } as never);
    expect(joined.resolution).toMatchObject({ outcome: 'revision_added' });
    expect((await drawings(projectA)).filter((r) => r.drawingNumber === 'E-300')).toHaveLength(1);
  });

  it('4. one provider listing two files for the same number (Rev 00 and Rev 01) yields ONE drawing with two revisions', async () => {
    expect(await reconcile(projectA, 'sharepoint', { drawingNumber: 'P-400', revisionNumber: '00' })).toBe('created');
    expect(await reconcile(projectA, 'sharepoint', { drawingNumber: 'P-400', revisionNumber: '01' })).toBe('revision_added');
    const rows = (await drawings(projectA)).filter((r) => r.drawingNumber === 'P-400');
    expect(rows).toHaveLength(1);
    expect(await revisions(rows[0].id)).toHaveLength(2);
  });

  it('5. CONCURRENT first-time syncs of the same number from two providers produce exactly one drawing and neither fails', async () => {
    const results = await Promise.all([
      reconcile(projectA, 'sharepoint', { drawingNumber: 'C-500', revisionNumber: '00' }),
      reconcile(projectA, 'procore', { drawingNumber: 'c-500 ', revisionNumber: '00' }),
      reconcile(projectA, 'procore', { drawingNumber: 'C-500', revisionNumber: '01' }),
      reconcile(projectA, 'sharepoint', { drawingNumber: ' C-500', revisionNumber: '02' }),
    ]);
    expect(results.filter((r) => r === 'created')).toHaveLength(1);
    const rows = (await drawings(projectA)).filter((r) => r.drawingNumber.trim().toLowerCase() === 'c-500');
    expect(rows).toHaveLength(1);
    // Rev 00 arrived from both providers: it is one revision of one drawing, so 00/01/02 are stored once each.
    expect((await revisions(rows[0].id)).map((r) => r.revisionNumber).sort()).toEqual(['00', '01', '02']);
    expect(results.every((r) => ['created', 'revision_added', 'conflict', 'unchanged'].includes(r))).toBe(true);
  });

  it('5b. the SAME revision of the same drawing arriving from a second source is not inserted twice and does not fail the sync (UNIQUE drawing + revision number)', async () => {
    await reconcile(projectA, 'sharepoint', { drawingNumber: 'R-550', revisionNumber: '03' });
    expect(await reconcile(projectA, 'procore', { drawingNumber: 'R-550', revisionNumber: '03' })).toBe('unchanged');
    const rows = (await drawings(projectA)).filter((r) => r.drawingNumber === 'R-550');
    expect(rows).toHaveLength(1);
    expect(await revisions(rows[0].id)).toHaveLength(1);
  });

  it('6. project scope: the same number in another project is an independent drawing', async () => {
    await reconcile(projectA, 'sharepoint', { drawingNumber: 'X-600' });
    expect(await reconcile(projectB, 'sharepoint', { drawingNumber: 'X-600' })).toBe('created');
    expect((await drawings(projectB)).filter((r) => r.drawingNumber === 'X-600')).toHaveLength(1);
  });

  it('7. the database backstop blocks a raw second drawing record for an existing number even if a path bypassed the app guard', async () => {
    await reconcile(projectA, 'sharepoint', { drawingNumber: 'D-700' });
    await expect(sql`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, current_workflow_status)
      VALUES (${companyId}, ${projectA}, ${' d-700'}, 'bypass', 'UNDER_REVIEW')`).rejects.toMatchObject({ code: '23505' });
  });
});
