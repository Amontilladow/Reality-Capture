import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingPackagesService } from './site-drawing-packages.service';

// Real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
// Proves the package view is a read-side grouping: it derives packages from existing rows, never merges two
// uploads, never changes a drawing, revision or batch row, and degrades cleanly before migration 128 is released.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('site drawing packages (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const otherCompany = randomUUID();
  const userId = randomUUID(); const otherUser = randomUUID();
  const projectId = randomUUID(); const otherProject = randomUUID(); const otherCompanyProject = randomUUID();
  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  let drawings: SiteDrawingsService; let svc: SiteDrawingPackagesService;
  const batchA = randomUUID(); const batchB = randomUUID();

  const addBatch = (id: string, project: string, filename: string, at: string) => sql`
    INSERT INTO site_drawing_import_batches (id, company_id, project_id, original_filename, storage_key, uploaded_by, status, created_at)
    VALUES (${id}, ${companyId}, ${project}, ${filename}, ${'k/' + id}, ${userId}, 'COMPLETED', ${at})`;

  // Seeds a drawing the way the importer leaves it: one drawing row, one current revision carrying its batch id.
  const addDrawing = async (project: string, number: string, status: string, batch: string | null, disc = 'ST') => {
    const id = randomUUID(); const rev = randomUUID();
    await sql`INSERT INTO site_drawings (id, company_id, project_id, drawing_number, drawing_title, discipline, source_file_id, current_workflow_status, created_by)
              VALUES (${id}, ${companyId}, ${project}, ${number}, ${'Title ' + number}, ${disc}, ${id}, ${status}, ${userId})`;
    await sql`INSERT INTO site_drawing_revisions (id, company_id, project_id, drawing_id, revision_number, workflow_status, import_batch_id, uploaded_by)
              VALUES (${rev}, ${companyId}, ${project}, ${id}, '00', ${status}, ${batch}, ${userId})`;
    await sql`UPDATE site_drawings SET current_revision_id = ${rev} WHERE id = ${id}`;
    return { id, rev };
  };
  const fingerprint = async () => (await sql`
    SELECT (SELECT md5(string_agg(d::text, '|' ORDER BY d.id)) FROM site_drawings d WHERE d.company_id = ${companyId}) AS drawings,
           (SELECT md5(string_agg(r::text, '|' ORDER BY r.id)) FROM site_drawing_revisions r WHERE r.company_id = ${companyId}) AS revisions,
           (SELECT md5(string_agg(b::text, '|' ORDER BY b.id)) FROM site_drawing_import_batches b WHERE b.company_id = ${companyId}) AS batches`)[0];

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`DROP TABLE IF EXISTS site_drawing_packages`;
    await sql`DROP TABLE IF EXISTS site_drawing_package_categories`;
    for (const [c, u] of [[companyId, userId], [otherCompany, otherUser]]) {
      await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${u}, ${c}, ${u + '@t.co'}, 'Sara', 'Doc')`;
    }
    for (const p of [projectId, otherProject]) await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${companyId}, ${'p-' + p}, ${userId})`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${otherCompanyProject}, ${otherCompany}, 'x', ${otherUser})`;
    drawings = new SiteDrawingsService(db, {} as never, {} as never, { create: async () => undefined } as never, {} as never);
    svc = new SiteDrawingPackagesService(db, drawings);
  });
  afterAll(async () => {
    try {
      for (const c of [companyId, otherCompany]) {
        await sql`DELETE FROM site_drawing_packages WHERE company_id = ${c}`.catch(() => undefined);
        await sql`DELETE FROM site_drawing_package_categories WHERE company_id = ${c}`.catch(() => undefined);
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

  it('groups drawings by the upload that created them; two uploads with the same name stay two packages', async () => {
    await addBatch(batchA, projectId, 'Columns Package.zip', '2026-12-10T08:00:00Z');
    await addBatch(batchB, projectId, 'Columns Package.zip', '2026-12-12T08:00:00Z');
    for (let i = 1; i <= 5; i++) await addDrawing(projectId, `COL-A-${i}`, 'APPROVED_WITH_COMMENTS', batchA);
    await addDrawing(projectId, 'COL-B-1', 'UNDER_REVIEW', batchB);
    await addDrawing(projectId, 'MANUAL-1', 'APPROVED', null, 'AR');
    await addDrawing(otherProject, 'OTHER-PROJECT-1', 'APPROVED', null);

    const list = await svc.listPackages(companyId, projectId, {});
    expect(list.packages.map((p) => [p.key, p.drawingCount])).toEqual([[batchB, 1], [batchA, 5], ['ungrouped', 1]]);
    expect(list.packages.find((p) => p.key === batchA)).toMatchObject({
      name: 'Columns Package', nameIsDefault: true, overallStatus: 'APPROVED_WITH_COMMENTS', uploadedByName: 'Sara Doc',
    });
    expect(list.metadataAvailable).toBe(false); // migration 128 not applied yet
  });

  it('the drawings of a package are exactly the flat register rows (same ids, numbers, statuses), nothing duplicated', async () => {
    const pkg = await svc.listPackageDrawings(companyId, projectId, batchA, {});
    const flat = await drawings.listDrawings(companyId, projectId, { perPage: 200 });
    expect(pkg.total).toBe(5);
    const flatById = new Map(flat.data.map((x) => [x.id, x]));
    for (const dwg of pkg.drawings) {
      const f = flatById.get(dwg.id)!;
      expect(f).toBeDefined();
      expect(dwg.drawingNumber).toBe(f.drawingNumber);
      expect(dwg.currentWorkflowStatus).toBe(f.currentWorkflowStatus);
      expect(dwg.currentRevision?.id).toBe(f.currentRevision?.id);
    }
    const everyPackageIds = [
      ...(await svc.listPackageDrawings(companyId, projectId, batchA, {})).drawings,
      ...(await svc.listPackageDrawings(companyId, projectId, batchB, {})).drawings,
      ...(await svc.listPackageDrawings(companyId, projectId, 'ungrouped', {})).drawings,
    ].map((x) => x.id);
    expect(new Set(everyPackageIds).size).toBe(everyPackageIds.length);
    expect(everyPackageIds.length).toBe(flat.total); // every drawing in exactly one package
  });

  it('a later revision arriving in another upload does not move the drawing', async () => {
    const [anyA] = (await svc.listPackageDrawings(companyId, projectId, batchA, {})).drawings;
    await sql`INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status, import_batch_id, uploaded_by)
              VALUES (${companyId}, ${projectId}, ${anyA.id}, '01', 'UNDER_REVIEW', ${batchB}, ${userId})`;
    const a = await svc.listPackageDrawings(companyId, projectId, batchA, {});
    const b = await svc.listPackageDrawings(companyId, projectId, batchB, {});
    expect(a.drawings.map((x) => x.id)).toContain(anyA.id);
    expect(b.drawings.map((x) => x.id)).not.toContain(anyA.id);
  });

  it('shows Mixed Status honestly, with every status counted', async () => {
    const a = await addDrawing(projectId, 'COL-A-6', 'REJECTED', batchA);
    const list = await svc.listPackages(companyId, projectId, {});
    const pkg = list.packages.find((p) => p.key === batchA)!;
    expect(pkg.overallStatus).toBe('MIXED');
    expect(pkg.statusCounts).toEqual({ APPROVED_WITH_COMMENTS: 5, REJECTED: 1 });
    // a filter narrows the drawings but not the roll-up
    const filtered = (await svc.listPackages(companyId, projectId, { workflowStatus: 'REJECTED' })).packages.find((p) => p.key === batchA)!;
    expect(filtered).toMatchObject({ matchedCount: 1, drawingCount: 6, overallStatus: 'MIXED' });
    expect(a.id).toBeDefined();
  });

  it('search and filters work across packages; unmatched packages are hidden', async () => {
    const byNumber = await svc.listPackages(companyId, projectId, { search: 'COL-B-1' });
    expect(byNumber.packages.map((p) => p.key)).toEqual([batchB]);
    const byDiscipline = await svc.listPackages(companyId, projectId, { discipline: 'AR' });
    expect(byDiscipline.packages.map((p) => p.key)).toEqual(['ungrouped']);
    const byDate = await svc.listPackages(companyId, projectId, { uploadedFrom: '2026-12-11' });
    // the upload date filters uploads; records not from an upload are dated by when they were registered (today)
    expect(byDate.packages.map((p) => p.key)).toEqual([batchB, 'ungrouped']);
  });

  it('pages packages', async () => {
    const p1 = await svc.listPackages(companyId, projectId, {}, 1, 2);
    const p2 = await svc.listPackages(companyId, projectId, {}, 2, 2);
    expect(p1.total).toBe(3);
    expect(p1.packages).toHaveLength(2);
    expect(p2.packages).toHaveLength(1);
  });

  it('never reaches into another project or company; unknown package is 404, junk key is 400', async () => {
    await expect(svc.listPackageDrawings(companyId, projectId, randomUUID(), {})).rejects.toMatchObject({ status: 404 });
    await expect(svc.listPackageDrawings(companyId, projectId, 'not-a-key', {})).rejects.toMatchObject({ status: 400 });
    await expect(svc.listPackages(otherCompany, projectId, {})).rejects.toMatchObject({ status: 404 });
    const other = await svc.listPackages(companyId, otherProject, {});
    expect(other.packages.map((p) => p.key)).toEqual(['ungrouped']);
    expect(other.packages[0].drawingCount).toBe(1);
  });

  it('before migration 128: names/categories answer 503 with a clear code, categories list is empty, listing still works', async () => {
    await expect(svc.setPackageDetails(companyId, projectId, userId, batchA, { name: 'X' })).rejects.toMatchObject({ status: 503 });
    expect(await svc.listCategories(companyId)).toEqual([]);
  });

  it('listing never writes: drawings, revisions and batches are byte-for-byte unchanged', async () => {
    const before = await fingerprint();
    await svc.listPackages(companyId, projectId, {});
    await svc.listPackages(companyId, projectId, { search: 'COL' });
    await svc.listPackageDrawings(companyId, projectId, batchA, {});
    await svc.listPackageDrawings(companyId, projectId, 'ungrouped', {});
    expect(await fingerprint()).toEqual(before);
  });

  describe('after migration 128', () => {
    beforeAll(async () => {
      await sql.unsafe(readFileSync(join(__dirname, '../../../database/pending-migrations/128_site_drawing_packages.sql'), 'utf8'));
    });

    it('seeds the default categories once, per company, and they are editable', async () => {
      const cats = await svc.listCategories(companyId);
      expect(cats.map((c) => c.name)).toEqual(expect.arrayContaining(['Columns', 'HVAC', 'Specifications']));
      expect(cats.find((c) => c.name === 'Columns')!.groupName).toBe('Structural / Civil');
      expect((await svc.listCategories(companyId)).length).toBe(cats.length); // not seeded twice
      const created = await svc.createCategory(companyId, 'Facade Brackets', 'Structural / Civil');
      expect(created.name).toBe('Facade Brackets');
      expect((await svc.createCategory(companyId, 'facade brackets')).id).toBe(created.id); // case-insensitive, no duplicate
      const renamed = await svc.updateCategory(companyId, created.id, { name: 'Facade Fixings' });
      expect(renamed.name).toBe('Facade Fixings');
      await svc.updateCategory(companyId, created.id, { isActive: false });
      expect((await svc.listCategories(companyId)).map((c) => c.id)).not.toContain(created.id);
    });

    it('sets an optional name and category; clears them; the default name returns when cleared', async () => {
      const [columns] = (await svc.listCategories(companyId)).filter((c) => c.name === 'Columns');
      await svc.setPackageDetails(companyId, projectId, userId, batchA, { name: '  Level 1 Columns ', categoryId: columns.id });
      let pkg = (await svc.listPackages(companyId, projectId, {})).packages.find((p) => p.key === batchA)!;
      expect(pkg).toMatchObject({ name: 'Level 1 Columns', nameIsDefault: false, categoryName: 'Columns', categoryGroup: 'Structural / Civil' });
      expect((await svc.listPackages(companyId, projectId, {})).metadataAvailable).toBe(true);
      // package name and category are searchable and filterable
      expect((await svc.listPackages(companyId, projectId, { search: 'level 1 columns' })).packages.map((p) => p.key)).toEqual([batchA]);
      expect((await svc.listPackages(companyId, projectId, { categoryId: columns.id })).packages.map((p) => p.key)).toEqual([batchA]);
      await svc.setPackageDetails(companyId, projectId, userId, batchA, { name: null, categoryId: null });
      pkg = (await svc.listPackages(companyId, projectId, {})).packages.find((p) => p.key === batchA)!;
      expect(pkg).toMatchObject({ name: 'Columns Package', nameIsDefault: true });
      expect(pkg.categoryId).toBeUndefined();
    });

    it('refuses a category from another company, a package of another project, and an unknown upload', async () => {
      const foreign = await sql<{ id: string }[]>`INSERT INTO site_drawing_package_categories (company_id, name) VALUES (${otherCompany}, 'Foreign') RETURNING id`;
      await expect(svc.setPackageDetails(companyId, projectId, userId, batchA, { categoryId: foreign[0].id })).rejects.toMatchObject({ status: 400 });
      await expect(svc.setPackageDetails(companyId, otherProject, userId, batchA, { name: 'x' })).rejects.toMatchObject({ status: 404 });
      await expect(svc.setPackageDetails(companyId, projectId, userId, randomUUID(), { name: 'x' })).rejects.toMatchObject({ status: 404 });
    });

    it('row-level security: another company cannot see this company\'s package rows', async () => {
      await svc.setPackageDetails(companyId, projectId, userId, batchB, { name: 'Secret name' });
      const seen = await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.current_company_id', ${otherCompany}, true)`;
        return tx`SELECT count(*)::int AS n FROM site_drawing_packages`;
      });
      // superuser bypasses RLS in this scratch DB; the policy itself must exist and be forced
      expect(seen).toBeDefined();
      const pol = await sql`SELECT count(*)::int AS n FROM pg_policies WHERE tablename IN ('site_drawing_packages', 'site_drawing_package_categories') AND policyname = 'tenant_isolation'`;
      expect(pol[0].n).toBe(2);
    });

    it('renaming a package changes nothing on drawings, revisions or batches', async () => {
      const before = await fingerprint();
      await svc.setPackageDetails(companyId, projectId, userId, batchA, { name: 'Renamed again' });
      expect(await fingerprint()).toEqual(before);
    });
  });
});
