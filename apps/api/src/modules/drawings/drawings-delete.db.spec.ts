import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ConflictException } from '@nestjs/common';
import { DrawingsService } from './drawings.service';

// Deleting a floor plan must never silently take a record's link with it. Against a real database, because the loss
// came from a foreign-key cascade. Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Floor plan deletion keeps linked records (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID();
  const userId = randomUUID();
  const projectId = randomUUID();
  let levelId: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const storage = { deleteIfExists: async () => undefined };
  const service = new DrawingsService(db, storage as never, {} as never, { remove: async () => undefined } as never);
  const remove = (id: string) => service.delete(companyId, projectId, id);

  async function plan(level: string | null = null) {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO drawings (company_id, project_id, level_id, title, storage_key, uploaded_by)
      VALUES (${companyId}, ${projectId}, ${level}, 'Plan', ${randomUUID()}, ${userId}) RETURNING id`;
    return row.id;
  }
  async function pin(drawingId: string) {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO locations (company_id, drawing_id, name, pos_x_norm, pos_y_norm, pin_purpose, created_via)
      VALUES (${companyId}, ${drawingId}, 'Pin', 0.5, 0.5, 'issue', 'floor_plan_tap') RETURNING id`;
    return row.id;
  }
  async function linkDocument(locationId: string) {
    const [doc] = await sql<{ id: string }[]>`
      INSERT INTO documents (company_id, project_id, doc_type, title, uploaded_by)
      SELECT ${companyId}, ${projectId}, (enum_range(NULL::doc_type_enum))[1], 'Method statement', ${userId} RETURNING id`;
    const [link] = await sql<{ id: string }[]>`
      INSERT INTO document_links (company_id, document_id, location_id, linked_by)
      VALUES (${companyId}, ${doc.id}, ${locationId}, ${userId}) RETURNING id`;
    return { documentId: doc.id, linkId: link.id };
  }
  const exists = async (table: string, id: string) => (await sql`SELECT 1 FROM ${sql(table)} WHERE id = ${id}`).length === 1;
  const linkTarget = async (id: string) => (await sql`SELECT location_id FROM document_links WHERE id = ${id}`)[0]?.locationId;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 3, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'d-' + companyId}, ${'d-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
              VALUES (${userId}, ${companyId}, ${userId + '@d.co'}, 'Del', 'Tester', 'super_admin')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Del', ${userId})`;
    const [b] = await sql<{ id: string }[]>`
      INSERT INTO buildings (company_id, project_id, name) VALUES (${companyId}, ${projectId}, 'B') RETURNING id`;
    [{ id: levelId }] = await sql<{ id: string }[]>`
      INSERT INTO levels (company_id, building_id, name, level_order) VALUES (${companyId}, ${b.id}, 'L1', 1) RETURNING id`;
  });
  afterAll(async () => {
    try {
      for (const t of ['document_links', 'documents', 'captures', 'issues', 'snag_items', 'qaqc_records', 'timeline_entries',
                       'locations', 'drawings', 'levels', 'buildings', 'projects', 'users']) {
        await sql`DELETE FROM ${sql(t)} WHERE company_id = ${companyId}`;
      }
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally {
      await sql.end();
    }
  });

  it('refuses a plan whose pin holds a document link, and changes nothing', async () => {
    const drawingId = await plan();
    const locationId = await pin(drawingId);
    const { documentId, linkId } = await linkDocument(locationId);

    await expect(remove(drawingId)).rejects.toThrow(ConflictException);

    expect(await exists('drawings', drawingId)).toBe(true);
    expect(await linkTarget(linkId)).toBe(locationId);
    expect(await exists('documents', documentId)).toBe(true);
  });

  it('keeps every link and document when several pins and links are involved', async () => {
    const drawingId = await plan();
    const first = await pin(drawingId);
    const second = await pin(drawingId);
    const emptyPin = await pin(drawingId);
    const links = [await linkDocument(first), await linkDocument(first), await linkDocument(second)];

    await expect(remove(drawingId)).rejects.toThrow(/3 document links/);

    expect(await exists('drawings', drawingId)).toBe(true);
    expect(await exists('locations', emptyPin)).toBe(true);
    for (const l of links) {
      expect(await exists('document_links', l.linkId)).toBe(true);
      expect(await exists('documents', l.documentId)).toBe(true);
    }
  });

  it('keeps the link when the pin can move to the plan floor', async () => {
    const drawingId = await plan(levelId);
    const locationId = await pin(drawingId);
    const { linkId } = await linkDocument(locationId);

    await remove(drawingId);

    expect(await exists('drawings', drawingId)).toBe(false);
    expect(await linkTarget(linkId)).toBe(locationId);
    expect((await sql`SELECT level_id FROM locations WHERE id = ${locationId}`)[0].levelId).toBe(levelId);
  });

  it('waits for a link that is being added while the plan is deleted', async () => {
    const drawingId = await plan();
    const locationId = await pin(drawingId);
    let release!: () => void;
    let inserted!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const ready = new Promise<void>((r) => { inserted = r; });
    const [doc] = await sql<{ id: string }[]>`
      INSERT INTO documents (company_id, project_id, doc_type, title, uploaded_by)
      SELECT ${companyId}, ${projectId}, (enum_range(NULL::doc_type_enum))[1], 'Late', ${userId} RETURNING id`;
    const linking = sql.begin(async (tx) => {
      await tx`INSERT INTO document_links (company_id, document_id, location_id, linked_by)
               VALUES (${companyId}, ${doc.id}, ${locationId}, ${userId})`;
      inserted();
      await hold;
    });
    await ready;
    const deleting = remove(drawingId).then(() => 'deleted', (e: unknown) => e);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await linking;

    expect(await deleting).toBeInstanceOf(ConflictException);
    expect((await sql`SELECT 1 FROM document_links WHERE document_id = ${doc.id}`).length).toBe(1);
  });

  it('deletes an unused plan, with or without an empty pin', async () => {
    const bare = await plan();
    const withPin = await plan();
    const emptyPin = await pin(withPin);

    await remove(bare);
    await remove(withPin);

    expect(await exists('drawings', bare)).toBe(false);
    expect(await exists('drawings', withPin)).toBe(false);
    expect(await exists('locations', emptyPin)).toBe(false);
  });

  const holders: [string, (locationId: string) => Promise<unknown>][] = [
    ['capture', (l) => sql`INSERT INTO captures (company_id, project_id, location_id, captured_by, capture_type, captured_at, original_key, original_size_bytes, original_mime_type)
                           VALUES (${companyId}, ${projectId}, ${l}, ${userId}, 'photo_standard', NOW(), ${randomUUID()}, 1, 'image/jpeg')`],
    ['issue', (l) => sql`INSERT INTO issues (company_id, project_id, location_id, created_by, issue_type, title)
                         VALUES (${companyId}, ${projectId}, ${l}, ${userId}, 'defect', 'Crack')`],
    ['snag', (l) => sql`INSERT INTO snag_items (company_id, project_id, location_id, created_by, title)
                        VALUES (${companyId}, ${projectId}, ${l}, ${userId}, 'Snag')`],
    ['QA/QC record', (l) => sql`INSERT INTO qaqc_records (company_id, project_id, location_id, record_type, record_number, subject, description, discipline, issued_by)
                                VALUES (${companyId}, ${projectId}, ${l}, 'ncr', ${randomUUID().slice(0, 8)}, 'Slab', 'Slab', 'structural', ${userId})`],
    ['timeline entry', (l) => sql`INSERT INTO timeline_entries (company_id, project_id, location_id, entry_date, title, created_by, phase)
                                  SELECT ${companyId}, ${projectId}, ${l}, NOW(), 'Entry', ${userId}, (enum_range(NULL::project_phase_enum))[1]`],
  ];
  // QA/QC records and document links refuse the delete; the rest survive without the pin (#428).
  it.each(holders.filter(([name]) => name === 'QA/QC record'))('refuses a plan whose pin holds a %s', async (_name, attach) => {
    const drawingId = await plan();
    const locationId = await pin(drawingId);
    await attach(locationId);

    await expect(remove(drawingId)).rejects.toThrow(ConflictException);
    expect(await exists('drawings', drawingId)).toBe(true);
    expect(await exists('locations', locationId)).toBe(true);
  });

  it.each(holders.filter(([name]) => name !== 'QA/QC record'))('keeps the %s when the plan and its pin are deleted', async (name, attach) => {
    const table = { capture: 'captures', issue: 'issues', snag: 'snag_items', 'timeline entry': 'timeline_entries' }[name]!;
    const count = async () => (await sql`SELECT count(*)::int AS n FROM ${sql(table)} WHERE company_id = ${companyId}`)[0].n as number;
    const drawingId = await plan();
    const locationId = await pin(drawingId);
    await attach(locationId);
    const before = await count();

    await remove(drawingId);

    expect(await exists('locations', locationId)).toBe(false);
    expect(await count()).toBe(before);
  });
});
