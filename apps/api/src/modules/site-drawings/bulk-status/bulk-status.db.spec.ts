import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingPackagesService } from '../packages/site-drawing-packages.service';
import { SafeBulkStatusService } from './bulk-status.service';

// Real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('safe bulk status (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const otherCompany = randomUUID();
  const userId = randomUUID(); const otherUser = randomUUID();
  const projectId = randomUUID(); const otherProject = randomUUID(); const otherCompanyProject = randomUUID();
  const batch = randomUUID();
  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  let svc: SafeBulkStatusService;

  const add = async (project: string, number: string, status: string, opts: { extraction?: string; company?: string; batchId?: string | null } = {}) => {
    const id = randomUUID(); const rev = randomUUID(); const company = opts.company ?? companyId;
    await sql`INSERT INTO site_drawings (id, company_id, project_id, drawing_number, drawing_title, discipline, source_file_id, current_workflow_status, created_by)
              VALUES (${id}, ${company}, ${project}, ${number}, ${'Title ' + number}, 'ST', ${id}, ${status}, ${company === companyId ? userId : otherUser})`;
    await sql`INSERT INTO site_drawing_revisions (id, company_id, project_id, drawing_id, revision_number, workflow_status, extraction_status, import_batch_id, uploaded_by)
              VALUES (${rev}, ${company}, ${project}, ${id}, '00', ${status}, ${opts.extraction ?? 'CONFIRMED'}, ${opts.batchId === undefined ? batch : opts.batchId}, ${company === companyId ? userId : otherUser})`;
    await sql`UPDATE site_drawings SET current_revision_id = ${rev} WHERE id = ${id}`;
    return { id, rev };
  };
  const statusOf = async (id: string) => (await sql`SELECT current_workflow_status AS s FROM site_drawings WHERE id = ${id}`)[0].s as string;
  const writes = async () => (await sql`
    SELECT (SELECT count(*)::int FROM audit_log WHERE company_id = ${companyId} AND action LIKE 'site_drawing.bulk_status%') AS audit,
           (SELECT count(*)::int FROM drawing_change_events WHERE company_id = ${companyId}) AS events`)[0];

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    for (const [c, u] of [[companyId, userId], [otherCompany, otherUser]]) {
      await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${u}, ${c}, ${u + '@t.co'}, 'Sara', 'Doc')`;
    }
    for (const p of [projectId, otherProject]) await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${companyId}, ${'p-' + p}, ${userId})`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${otherCompanyProject}, ${otherCompany}, 'x', ${otherUser})`;
    await sql`INSERT INTO site_drawing_import_batches (id, company_id, project_id, original_filename, storage_key, uploaded_by, status)
              VALUES (${batch}, ${companyId}, ${projectId}, 'Pkg.zip', 'k/b', ${userId}, 'COMPLETED')`;
    const drawings = new SiteDrawingsService(db, {} as never, {} as never, { create: async () => undefined } as never, {} as never);
    svc = new SafeBulkStatusService(db, drawings, new SiteDrawingPackagesService(db, drawings));
  });
  afterAll(async () => {
    try {
      await sql`DROP TRIGGER IF EXISTS test_boom ON site_drawings`;
      await sql`DROP FUNCTION IF EXISTS test_boom_fn()`;
      for (const c of [companyId, otherCompany]) {
        await sql`DELETE FROM audit_log WHERE company_id = ${c}`.catch(() => undefined);
        await sql`DELETE FROM drawing_change_event_recipients WHERE company_id = ${c}`.catch(() => undefined);
        await sql`DELETE FROM drawing_change_events WHERE company_id = ${c}`.catch(() => undefined);
        await sql`DELETE FROM site_drawing_revision_conflicts WHERE company_id = ${c}`.catch(() => undefined);
        await sql`UPDATE site_drawings SET current_revision_id = NULL WHERE company_id = ${c}`;
        await sql`DELETE FROM site_drawing_revisions WHERE company_id = ${c}`;
        await sql`DELETE FROM site_drawings WHERE company_id = ${c}`;
        await sql`DELETE FROM site_drawing_import_batches WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('a dry run reports every drawing and writes nothing at all', async () => {
    const ok = await add(projectId, 'P-OK', 'UNDER_REVIEW');
    const same = await add(projectId, 'P-SAME', 'APPROVED');
    const review = await add(projectId, 'P-REVIEW', 'UNDER_REVIEW', { extraction: 'NEEDS_REVIEW' });
    const before = await writes();
    const r = await svc.run(companyId, projectId, userId, { drawingIds: [ok.id, same.id, review.id], workflowStatus: 'APPROVED' }, true);
    expect(r).toMatchObject({ dryRun: true, applied: false, counts: { requested: 3, wouldUpdate: 1, unchanged: 1, excluded: 1, updated: 0 } });
    expect(r.drawings.find((x) => x.drawingId === review.id)).toMatchObject({ outcome: 'EXCLUDED', code: 'EXTRACTION_NEEDS_REVIEW' });
    expect(await statusOf(ok.id)).toBe('UNDER_REVIEW');
    expect(await writes()).toEqual(before);
  });

  it('ALL_OR_NOTHING (the default): one excluded drawing means NO drawing is changed', async () => {
    const ok = await add(projectId, 'AON-OK', 'UNDER_REVIEW');
    const conflict = await add(projectId, 'AON-CONFLICT', 'UNDER_REVIEW', { extraction: 'CONFLICT' });
    const before = await writes();
    const r = await svc.run(companyId, projectId, userId, { drawingIds: [ok.id, conflict.id], workflowStatus: 'APPROVED' }, false);
    expect(r).toMatchObject({ applied: false, mode: 'ALL_OR_NOTHING', counts: { updated: 0, excluded: 1, wouldUpdate: 1 } });
    expect(await statusOf(ok.id)).toBe('UNDER_REVIEW');
    expect(await writes()).toEqual(before);
  });

  it('ELIGIBLE_ONLY changes just the eligible drawings, explains each exclusion, and audits every drawing', async () => {
    const a = await add(projectId, 'EO-A', 'UNDER_REVIEW'); const b = await add(projectId, 'EO-B', 'REVISE_RESUBMIT');
    const review = await add(projectId, 'EO-REVIEW', 'UNDER_REVIEW', { extraction: 'NEEDS_REVIEW' });
    const withdrawn = await add(projectId, 'EO-WD', 'WITHDRAWN');
    const open = await add(projectId, 'EO-CONFLICT', 'UNDER_REVIEW');
    await sql`INSERT INTO site_drawing_revision_conflicts (company_id, project_id, drawing_id, existing_revision_id, revision_number, reason)
              VALUES (${companyId}, ${projectId}, ${open.id}, ${open.rev}, '00', 'different file, same revision')`;
    const r = await svc.run(companyId, projectId, userId, { drawingIds: [a.id, b.id, review.id, withdrawn.id, open.id], workflowStatus: 'APPROVED_WITH_COMMENTS', mode: 'ELIGIBLE_ONLY', reason: 'Consultant letter 14 Dec' }, false);
    expect(r).toMatchObject({ applied: true, counts: { requested: 5, updated: 2, excluded: 3 } });
    expect(await statusOf(a.id)).toBe('APPROVED_WITH_COMMENTS');
    expect(await statusOf(b.id)).toBe('APPROVED_WITH_COMMENTS');
    for (const x of [review, withdrawn, open]) expect(await statusOf(x.id)).not.toBe('APPROVED_WITH_COMMENTS');
    expect(r.drawings.filter((x) => x.outcome === 'EXCLUDED').map((x) => x.code).sort())
      .toEqual(['EXTRACTION_NEEDS_REVIEW', 'OPEN_REVISION_CONFLICT', 'WITHDRAWN_OR_SUPERSEDED_DRAWING']);

    // The current revision carries the new status (history untouched); one change event per updated drawing, grouped by the operation.
    expect((await sql`SELECT workflow_status AS s FROM site_drawing_revisions WHERE id = ${a.rev}`)[0].s).toBe('APPROVED_WITH_COMMENTS');
    const events = await sql`SELECT drawing_id, from_status, to_status, actor_user_id FROM drawing_change_events WHERE batch_id = ${r.operationId} ORDER BY drawing_id`;
    expect(events.map((e) => e.drawingId).sort()).toEqual([a.id, b.id].sort());
    expect(events.every((e) => e.toStatus === 'APPROVED_WITH_COMMENTS' && e.actorUserId === userId)).toBe(true);
    // One audit row per drawing and one for the operation.
    const perDrawing = await sql`SELECT resource_id, changes, metadata FROM audit_log WHERE action = 'site_drawing.bulk_status_changed' AND metadata->>'operationId' = ${r.operationId}`;
    expect(perDrawing.map((x) => x.resourceId).sort()).toEqual([a.id, b.id].sort());
    expect(perDrawing[0].metadata).toMatchObject({ mode: 'ELIGIBLE_ONLY', reason: 'Consultant letter 14 Dec' });
    expect((await sql`SELECT count(*)::int AS n FROM audit_log WHERE action = 'site_drawing.bulk_status_operation' AND resource_id = ${r.operationId}`)[0].n).toBe(1);
  });

  it('is atomic: a failure on the LAST drawing rolls back every earlier change, event and audit row', async () => {
    const one = await add(projectId, 'AT-1', 'UNDER_REVIEW'); const two = await add(projectId, 'AT-2', 'UNDER_REVIEW');
    const boom = await add(projectId, 'AT-ZZ-BOOM', 'UNDER_REVIEW');
    await sql`CREATE OR REPLACE FUNCTION test_boom_fn() RETURNS trigger AS $$ BEGIN
                IF NEW.drawing_number = 'AT-ZZ-BOOM' AND NEW.current_workflow_status = 'APPROVED' THEN RAISE EXCEPTION 'forced failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`;
    await sql`CREATE TRIGGER test_boom BEFORE UPDATE ON site_drawings FOR EACH ROW EXECUTE FUNCTION test_boom_fn()`;
    const before = await writes();
    try {
      await expect(svc.run(companyId, projectId, userId, { drawingIds: [one.id, two.id, boom.id], workflowStatus: 'APPROVED' }, false))
        .rejects.toThrow(/rolled back/);
    } finally { await sql`DROP TRIGGER IF EXISTS test_boom ON site_drawings`; }
    for (const x of [one, two, boom]) {
      expect(await statusOf(x.id)).toBe('UNDER_REVIEW');
      expect((await sql`SELECT workflow_status AS s FROM site_drawing_revisions WHERE id = ${x.rev}`)[0].s).toBe('UNDER_REVIEW');
    }
    expect(await writes()).toEqual(before);
  });

  it('only the CURRENT revision changes; an older revision keeps its status', async () => {
    const dwg = await add(projectId, 'HIST-1', 'UNDER_REVIEW');
    const oldRev = randomUUID();
    await sql`INSERT INTO site_drawing_revisions (id, company_id, project_id, drawing_id, revision_number, workflow_status, is_superseded, uploaded_by)
              VALUES (${oldRev}, ${companyId}, ${projectId}, ${dwg.id}, 'A0', 'APPROVED', true, ${userId})`;
    const r = await svc.run(companyId, projectId, userId, { drawingIds: [dwg.id], workflowStatus: 'REJECTED' }, false);
    expect(r.applied).toBe(true);
    expect((await sql`SELECT workflow_status AS s FROM site_drawing_revisions WHERE id = ${oldRev}`)[0].s).toBe('APPROVED');
    expect((await sql`SELECT workflow_status AS s FROM site_drawing_revisions WHERE id = ${dwg.rev}`)[0].s).toBe('REJECTED');
  });

  it('a package selection expands to its drawings; ids from another project or company are NOT_FOUND', async () => {
    const p1 = await add(projectId, 'PK-1', 'UNDER_REVIEW', { batchId: batch }); const p2 = await add(projectId, 'PK-2', 'UNDER_REVIEW', { batchId: batch });
    const foreignProject = await add(otherProject, 'FP-1', 'UNDER_REVIEW', { batchId: null });
    const foreignCompany = await add(otherCompanyProject, 'FC-1', 'UNDER_REVIEW', { company: otherCompany, batchId: null });
    const viaPackage = await svc.run(companyId, projectId, userId, { packageKeys: [batch], workflowStatus: 'APPROVED' }, true);
    const ids = viaPackage.drawings.map((x) => x.drawingId);
    expect(ids).toEqual(expect.arrayContaining([p1.id, p2.id]));
    expect(ids).not.toContain(foreignProject.id);
    const r = await svc.run(companyId, projectId, userId, { drawingIds: [foreignProject.id, foreignCompany.id], workflowStatus: 'APPROVED', mode: 'ELIGIBLE_ONLY' }, false);
    expect(r).toMatchObject({ applied: false, counts: { excluded: 2, updated: 0 } });
    expect(r.drawings.every((x) => x.code === 'NOT_FOUND')).toBe(true);
    expect(await statusOf(foreignProject.id)).toBe('UNDER_REVIEW');
    expect(await statusOf(foreignCompany.id)).toBe('UNDER_REVIEW');
  });

  it('rejects an empty selection and an oversized one before touching anything', async () => {
    await expect(svc.run(companyId, projectId, userId, { workflowStatus: 'APPROVED' }, false)).rejects.toBeInstanceOf(BadRequestException);
    const tooMany = Array.from({ length: 501 }, () => randomUUID());
    await expect(svc.run(companyId, projectId, userId, { drawingIds: tooMany, workflowStatus: 'APPROVED' }, false)).rejects.toThrow(/limited to 500/);
  });
});
