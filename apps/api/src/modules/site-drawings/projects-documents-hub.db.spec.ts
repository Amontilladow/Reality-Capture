import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDashboardService } from './site-drawing-dashboard.service';
import { SiteDrawingImportService } from './import/site-drawing-import.service';
import { ProjectContractorsService } from '../project-contractors/project-contractors.service';

// Projects Documents Hub, Phase 1 (migration 131), against a real database (opt-in, DISPOSABLE only):
// DRAWING_DB_TEST_URL=postgres://...  Proves the approved identity rules and the three safeguards end to end
// through the services (the raw SQL rules are also covered by migration 131's own checks):
//   Site Drawings: project + number, unchanged.  Other categories: project + category + contractor + number.
//   1. contractor validated in the database (same project, right type, active)
//   2. concurrent same-identity uploads cannot create two documents
//   3. a discipline mismatch is held for review and never supersedes anything until a person decides
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Projects Documents Hub: categories, contractor identity and safeguards (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID();
  const projectId = randomUUID(); const otherProjectId = randomUUID();
  const tenant = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) as Promise<T> };
  const db = tenant as never;
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? 1024, download: async (k: string) => objects.get(k) ?? Buffer.from(''),
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async () => undefined, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const svc = new SiteDrawingsService(db, storage, {} as never, {} as never);
  const dashboard = new SiteDrawingDashboardService(db);
  const review = new SiteDrawingImportService(db, storage, {} as never);
  const contractors = new ProjectContractorsService(db);

  let mainContractor: string; let subA: string; let subB: string; let subOtherProject: string;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'Sara', 'Ali')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Hub', ${userId}), (${otherProjectId}, ${companyId}, 'Other', ${userId})`;
    // Project settings: the main contractor and the subcontractor slot (one row each), as configured today.
    await tenant.withTenant(companyId, (tx) => tx`
      INSERT INTO project_organizations (project_id, company_id, slot, name)
      VALUES (${projectId}, ${companyId}, 'main_contractor', 'Al Bahar MC'), (${projectId}, ${companyId}, 'subcontractor', 'M4 MEP')`);
    const list = await contractors.list(companyId, projectId);
    mainContractor = list.find((c) => c.partyType === 'main_contractor')!.id;
    subA = (await contractors.create(companyId, projectId, userId, 'subcontractor', 'Contractor A')).id;
    subB = (await contractors.create(companyId, projectId, userId, 'subcontractor', 'Contractor B')).id;
    subOtherProject = (await contractors.create(companyId, otherProjectId, userId, 'subcontractor', 'Contractor A')).id;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM project_contractors WHERE company_id = ${companyId}`;
      await sql`DELETE FROM project_organizations WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  const upload = async (num: string, rev: string, extra: Record<string, unknown> = {}, project = projectId) => {
    const storageKey = `${companyId}/documents/${project}/${randomUUID()}.pdf`;
    objects.set(storageKey, Buffer.from(`${num}@${rev}@${randomUUID()}`));
    return svc.registerDrawing(companyId, project, userId, {
      drawingNumber: num, drawingTitle: `Doc ${num}`, revisionNumber: rev, workflowStatus: 'UNDER_REVIEW', storageKey, ...extra,
    } as never);
  };
  const material = (contractorId: string, discipline = 'Civil') =>
    ({ documentCategory: 'SUBCONTRACTOR_MATERIAL', contractorId, discipline });
  const docRows = (num: string) => sql<{ id: string; contractorId: string | null; documentCategory: string }[]>`
    SELECT id, contractor_id, document_category FROM site_drawings WHERE project_id = ${projectId} AND site_drawing_number_key(drawing_number) = ${num.toLowerCase()}`;

  it('linked settings records appear in the registry with their settings names', async () => {
    const list = await contractors.list(companyId, projectId);
    expect(list.filter((c) => c.projectOrganizationId).map((c) => c.name).sort()).toEqual(['Al Bahar MC', 'M4 MEP']);
  });

  it('Site Drawings are unchanged: discipline from the number, the same number becomes a new revision', async () => {
    const a = await upload('P1-SD-CW-000001', '00');
    expect(a.documentCategory).toBe('SITE_DRAWING');
    expect(a.discipline).toBe('CW');
    expect(a.disciplineTab).toBe('CIVIL');
    const b = await upload('p1-sd-cw-000001 ', '01');
    expect(b.id).toBe(a.id);
    expect(b.resolution?.outcome).toBe('revision_added');
  });

  it('same number from two contractors = two independent documents; a new revision of A never touches B', async () => {
    const a1 = await upload('MAT-001', '00', material(subA));
    const b1 = await upload('MAT-001', '00', material(subB));
    expect(a1.id).not.toBe(b1.id);
    expect(a1.resolution?.outcome).toBe('created');
    expect(b1.resolution?.outcome).toBe('created');
    const a2 = await upload('mat-001', '01', material(subA));
    expect(a2.id).toBe(a1.id);
    expect(a2.resolution?.outcome).toBe('revision_added');
    const b = await svc.getDrawing(companyId, projectId, b1.id);
    expect(b.currentRevision?.revisionNumber).toBe('00');
    expect(b.currentRevision?.isSuperseded).toBe(false);
    // Revision history stays per document (the legacy grouping never joins two contractors' documents).
    expect((await svc.listRevisions(companyId, projectId, b1.id)).map((r) => r.revisionNumber)).toEqual(['00']);
    expect((await svc.listRevisions(companyId, projectId, a1.id)).map((r) => r.revisionNumber).sort()).toEqual(['00', '01']);
  });

  it('the same number in another category, as a Site Drawing, or in another project stays separate', async () => {
    const mc = await upload('MAT-001', '00', { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: mainContractor, discipline: 'MEP' });
    const sd = await upload('MAT-001', '00');
    const other = await upload('MAT-001', '00', material(subOtherProject), otherProjectId);
    expect(new Set([mc.id, sd.id, other.id]).size).toBe(3);
    expect((await docRows('MAT-001')).length).toBe(4); // A, B, MC (+ the Site Drawing) in this project
  });

  it('Method Statements carry the submission type; Main and Sub with the same number are separate', async () => {
    const m = await upload('MS-005', '00', { documentCategory: 'METHOD_STATEMENT', contractorId: mainContractor, submissionType: 'main_contractor', discipline: 'Civil' });
    const s = await upload('MS-005', '00', { documentCategory: 'METHOD_STATEMENT', contractorId: subA, submissionType: 'subcontractor', discipline: 'Civil' });
    expect(m.id).not.toBe(s.id);
    expect(m.submissionType).toBe('main_contractor');
    expect(s.submissionType).toBe('subcontractor');
  });

  it('safeguard 1: contractor checked for presence, project, type, active state; discipline must be a category tab', async () => {
    await expect(upload('MAT-900', '00', { documentCategory: 'SUBCONTRACTOR_MATERIAL', discipline: 'Civil' })).rejects.toThrow(BadRequestException);
    await expect(upload('MAT-901', '00', material(subOtherProject))).rejects.toThrow(/not registered on this project/);
    await expect(upload('MAT-902', '00', { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: subA, discipline: 'Civil' })).rejects.toThrow(/registered as a subcontractor/);
    await expect(upload('MS-903', '00', { documentCategory: 'METHOD_STATEMENT', contractorId: subA, discipline: 'Civil' })).rejects.toThrow(/submission type/);
    await expect(upload('CALC-904', '00', { documentCategory: 'SUBCONTRACTOR_CALCULATION', contractorId: subA, discipline: 'Civil' })).rejects.toThrow(/Structural or MEP/);
    await expect(upload('MAT-905', '00', { contractorId: subA })).rejects.toThrow(/do not take a contractor/);
    // The database refuses the same things even when the service is bypassed.
    await expect(tenant.withTenant(companyId, (tx) => tx`
      INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, discipline, source_file_id, created_by, document_category, contractor_id, submission_type)
      VALUES (${companyId}, ${projectId}, 'RAW-1', 'raw', 'Civil', ${randomUUID()}, ${userId}, 'SUBCONTRACTOR_MATERIAL', ${subOtherProject}, 'subcontractor')`)).rejects.toMatchObject({ code: '23503' });
    await expect(tenant.withTenant(companyId, (tx) => tx`
      INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, discipline, source_file_id, created_by, document_category, contractor_id, submission_type)
      VALUES (${companyId}, ${projectId}, 'RAW-2', 'raw', 'Civil', ${randomUUID()}, ${userId}, 'METHOD_STATEMENT', ${subA}, NULL)`)).rejects.toMatchObject({ code: '23514' });
  });

  it('deactivated contractors: refused for new documents, kept (and revisable) on existing ones; used ones cannot be deleted', async () => {
    const c = await contractors.create(companyId, projectId, userId, 'subcontractor', 'Contractor D');
    const doc = await upload('MAT-300', '00', material(c.id));
    await expect(contractors.remove(companyId, projectId, c.id)).rejects.toThrow(ConflictException);
    const deactivated = await contractors.setActive(companyId, projectId, c.id, userId, false);
    expect(deactivated.isActive).toBe(false);
    await expect(upload('MAT-301', '00', material(c.id))).rejects.toThrow(/deactivated/);
    const rev = await upload('MAT-300', '01', material(c.id)).catch((e) => e);
    // A new revision of an existing document by its deactivated contractor goes through "Add Revision" on the document.
    expect(rev).toBeInstanceOf(BadRequestException);
    const storageKey = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`; objects.set(storageKey, Buffer.from('rev01'));
    const added = await svc.addRevision(companyId, projectId, doc.id, userId, { revisionNumber: '01', workflowStatus: 'UNDER_REVIEW', storageKey } as never);
    expect(added.id).toBe(doc.id);
    expect(added.currentRevision?.revisionNumber).toBe('01');
    const unused = await contractors.create(companyId, projectId, userId, 'subcontractor', 'Temp');
    await expect(contractors.remove(companyId, projectId, unused.id)).resolves.toBeUndefined();
  });

  it('renames keep the id; a linked entry is renamed in project settings and follows it', async () => {
    const renamed = await contractors.rename(companyId, projectId, subA, 'Contractor A Trading');
    expect(renamed.id).toBe(subA);
    expect((await docRows('MAT-001')).filter((r) => r.contractorId === subA)).toHaveLength(1);
    const linked = (await contractors.list(companyId, projectId)).find((c) => c.name === 'M4 MEP')!;
    await expect(contractors.rename(companyId, projectId, linked.id, 'X')).rejects.toThrow(/project settings/);
    await tenant.withTenant(companyId, (tx) => tx`UPDATE project_organizations SET name = 'M4 MEP LLC' WHERE project_id = ${projectId} AND slot = 'subcontractor'`);
    const after = (await contractors.list(companyId, projectId)).find((c) => c.id === linked.id)!;
    expect(after.name).toBe('M4 MEP LLC');
  });

  it('safeguard 2: simultaneous uploads of a new document with the same identity create exactly one document', async () => {
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => upload('MAT-RACE', '00', material(subB))));
    const rows = await docRows('MAT-RACE');
    expect(rows).toHaveLength(1);
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof upload>>> => r.status === 'fulfilled');
    expect(ok.length).toBeGreaterThan(0);
    for (const r of ok) expect(r.value.id).toBe(rows[0].id);
    expect(ok.filter((r) => r.value.resolution?.outcome === 'created')).toHaveLength(1);
    const [{ n }] = await sql<{ n: string }[]>`SELECT count(*) AS n FROM site_drawing_revisions WHERE drawing_id = ${rows[0].id} AND revision_number = '00' AND extraction_status <> 'CONFLICT'`;
    expect(Number(n)).toBe(1);
  });

  it('safeguard 3: a discipline mismatch is held for review and nothing is superseded until a person decides', async () => {
    const r0 = await upload('MAT-200', '00', material(subA, 'Civil'));
    const mep = await upload('MAT-200', '01', material(subA, 'MEP'));
    expect(mep.id).toBe(r0.id);
    expect(mep.resolution?.outcome).toBe('conflict');
    expect(mep.currentRevision?.revisionNumber).toBe('00');
    expect(mep.currentRevision?.isSuperseded).toBe(false);
    // While that conflict is open, even a matching-discipline upload does not supersede automatically.
    const civil = await upload('MAT-200', '02', material(subA, 'Civil'));
    expect(civil.resolution?.outcome).toBe('conflict');
    expect(civil.currentRevision?.revisionNumber).toBe('00');

    const queue = (await review.listReviewQueue(companyId, projectId)).filter((q) => q.drawingNumber === 'MAT-200');
    const held = queue.find((q) => q.revisionNumber === '01')!;
    expect(held.proposedDiscipline).toBe('MEP');
    expect(held.documentDiscipline).toBe('Civil');
    expect(held.documentCategory).toBe('SUBCONTRACTOR_MATERIAL');

    // "Separate document": keeps category, contractor and the uploaded discipline; needs its own number.
    await expect(review.splitRevisionAsNewDrawing(companyId, projectId, held.id, { drawingNumber: 'MAT-200', drawingTitle: 'x', reviewNotes: 'n' } as never))
      .rejects.toThrow(ConflictException);
    await review.splitRevisionAsNewDrawing(companyId, projectId, held.id, { drawingNumber: 'MAT-200A', drawingTitle: 'MEP sheet', reviewNotes: 'separate document' } as never);
    const [split] = await sql<{ documentCategory: string; contractorId: string; discipline: string }[]>`
      SELECT document_category, contractor_id, discipline FROM site_drawings WHERE project_id = ${projectId} AND drawing_number = 'MAT-200A'`;
    expect(split).toEqual({ documentCategory: 'SUBCONTRACTOR_MATERIAL', contractorId: subA, discipline: 'MEP' });

    // "Genuine new revision": the held Rev 02 is confirmed and only then supersedes Rev 00.
    const rev02 = queue.find((q) => q.revisionNumber === '02')!;
    await review.confirmRevisionAsNew(companyId, projectId, rev02.id, 'confirmed by reviewer');
    const doc = await svc.getDrawing(companyId, projectId, r0.id);
    expect(doc.currentRevision?.revisionNumber).toBe('02');
    expect((await svc.listRevisions(companyId, projectId, r0.id)).find((r) => r.revisionNumber === '00')?.isSuperseded).toBe(true);
    // No open discipline conflict any more: the next upload supersedes automatically again.
    const r3 = await upload('MAT-200', '03', material(subA, 'Civil'));
    expect(r3.resolution?.outcome).toBe('revision_added');
  });

  it('register, filters and counts: Site Drawings by default; category, tab and contractor filters; tabs add up', async () => {
    await upload('P1-SD-ST-000001', '00');
    await upload('P1-SD-XQ-000009', '00'); // unrecognised code -> Other tab, never hidden
    const def = await svc.listDrawings(companyId, projectId, {});
    expect(def.data.every((x) => x.documentCategory === 'SITE_DRAWING')).toBe(true);
    const civilDrawings = await svc.listDrawings(companyId, projectId, { documentCategory: 'SITE_DRAWING', disciplineTab: 'CIVIL' });
    expect(civilDrawings.data.map((x) => x.drawingNumber)).toContain('P1-SD-CW-000001');
    const structural = await svc.listDrawings(companyId, projectId, { disciplineTab: 'STRUCTURAL' });
    expect(structural.data.map((x) => x.drawingNumber)).toEqual(['P1-SD-ST-000001']);
    const subMaterialsB = await svc.listDrawings(companyId, projectId, { documentCategory: 'SUBCONTRACTOR_MATERIAL', contractorId: subB });
    expect(subMaterialsB.data.map((x) => x.drawingNumber).sort()).toEqual(['MAT-001', 'MAT-RACE']);
    expect(subMaterialsB.data[0].contractorName).toBe('Contractor B');
    await expect(svc.listDrawings(companyId, projectId, { documentCategory: 'NOPE' as never })).rejects.toThrow(BadRequestException);

    const counts = await svc.getHubCounts(companyId, projectId);
    for (const c of Object.values(counts.categories)) {
      expect(Object.values(c.disciplines).reduce((a, b) => a + (b ?? 0), 0)).toBe(c.total);
    }
    expect(counts.categories.SITE_DRAWING.disciplines.OTHER).toBeGreaterThanOrEqual(1);
    expect(counts.categories.SITE_DRAWING.total).toBe(def.total);

    // Dashboard KPIs stay drawing-only.
    const stats = await dashboard.getDashboardStats(companyId, projectId);
    expect(stats.total).toBe(def.total);
    // Phase 2: each category tab gets its own KPIs, counted inside that category only.
    const subStats = await dashboard.getDashboardStats(companyId, projectId, 'SUBCONTRACTOR_MATERIAL');
    expect(subStats.total).toBe(counts.categories.SUBCONTRACTOR_MATERIAL.total);
    expect(subStats.total).toBeGreaterThan(0);
    const msStats = await dashboard.getDashboardStats(companyId, projectId, 'METHOD_STATEMENT');
    expect(msStats.total).toBe(counts.categories.METHOD_STATEMENT.total);
  });

  it('number checks and renames stay inside the document identity scope', async () => {
    expect((await svc.checkDrawingNumberExists(companyId, projectId, 'MAT-001')).exists).toBe(true); // the Site Drawing MAT-001
    expect((await svc.checkDrawingNumberExists(companyId, projectId, 'MAT-RACE')).exists).toBe(false);
    expect((await svc.checkDrawingNumberExists(companyId, projectId, 'MAT-RACE', undefined, 'SUBCONTRACTOR_MATERIAL', subB)).exists).toBe(true);
    expect((await svc.checkDrawingNumberExists(companyId, projectId, 'MAT-RACE', undefined, 'SUBCONTRACTOR_MATERIAL', subA)).exists).toBe(false);
    const [aDoc] = (await docRows('MAT-001')).filter((r) => r.contractorId === subA);
    await expect(svc.updateDrawing(companyId, projectId, aDoc.id, { drawingNumber: 'MAT-200' } as never)).rejects.toThrow(ConflictException); // A already has MAT-200
    await expect(svc.updateDrawing(companyId, projectId, aDoc.id, { drawingNumber: 'MAT-RACE' } as never)).resolves.toBeDefined(); // only B has MAT-RACE
    await expect(svc.updateDrawing(companyId, projectId, aDoc.id, { discipline: 'Structural' } as never)).rejects.toThrow(/Civil or MEP/);
  });
});
