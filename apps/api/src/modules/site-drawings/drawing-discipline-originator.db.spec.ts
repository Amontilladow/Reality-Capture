import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { SiteDrawingsService } from './site-drawings.service';

// Real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
// Discipline comes from the drawing number (...-SD-CW-...), the originator is the uploader, and both are editable.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('discipline from the drawing number, originator = uploader, edit (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID();
  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? 1024, download: async (k: string) => objects.get(k) ?? Buffer.from(''),
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async () => undefined, generateKey: () => `k/${randomUUID()}.pdf`,
  } as never;
  const svc = new SiteDrawingsService(db, storage, {} as never, { create: async () => undefined } as never, {} as never);

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'Sara', 'Ali')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  const register = async (num: string, extra: Record<string, unknown> = {}) => {
    const storageKey = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`;
    objects.set(storageKey, Buffer.from(num));
    return svc.registerDrawing(companyId, projectId, userId, { drawingNumber: num, drawingTitle: 'T', revisionNumber: '00', workflowStatus: 'UNDER_REVIEW', storageKey, ...extra } as never);
  };

  it('a new drawing gets discipline from its number and the uploader as originator', async () => {
    const a = await register('P0059-K00555-M4C-XXXX-XX-SD-CW-000004');
    const b = await register('P0059-K00555-M4C-RV06-00-SD-ST-000001');
    expect(a.discipline).toBe('CW'); expect(a.originator).toBe('Sara Ali');
    expect(b.discipline).toBe('ST'); expect(b.originator).toBe('Sara Ali');
  });

  it('the number wins over a typed discipline; an explicitly typed originator is kept', async () => {
    const r = await register('P0059-K00555-M4C-XXXX-XX-SD-MEP-000009', { discipline: 'Structural', originator: 'Consultant X' });
    expect(r.discipline).toBe('MEP'); expect(r.originator).toBe('Consultant X');
  });

  it('a number without the SD segment keeps what was supplied', async () => {
    const r = await register('A-101', { discipline: 'Architectural' });
    expect(r.discipline).toBe('Architectural');
  });

  it('an existing row with nothing stored still SHOWS the discipline from its number and the creator as originator', async () => {
    const id = randomUUID();
    await sql`INSERT INTO site_drawings (id, company_id, project_id, drawing_number, drawing_title, source_provider, source_file_id, created_by)
      VALUES (${id}, ${companyId}, ${projectId}, 'P1-SD-ST-000002', 't', 'internal', ${randomUUID()}, ${userId})`;
    const { data } = await svc.listDrawings(companyId, projectId, { page: 1, pageSize: 100 } as never);
    const row = data.find(x => x.id === id);
    const filtered = await svc.listDrawings(companyId, projectId, { discipline: 'ST', page: 1, pageSize: 100 } as never);
    expect(filtered.data.map(x => x.id)).toContain(id); // the discipline filter sees the derived value too
    expect(row).toMatchObject({ discipline: 'ST', originator: 'Sara Ali' });
    const stored = (await sql`SELECT discipline, originator FROM site_drawings WHERE id = ${id}`)[0];
    expect(stored).toMatchObject({ discipline: null, originator: null }); // nothing written to the existing row
  });

  it('edit: changes only the fields sent, an empty string clears', async () => {
    const a = await register('P0059-K00555-M4C-XXXX-XX-SD-CW-000100');
    const e1 = await svc.updateDrawing(companyId, projectId, a.id, { discipline: 'ST', originator: 'New Person', floorOrLevel: 'L3' } as never);
    expect(e1).toMatchObject({ discipline: 'ST', originator: 'New Person', floorOrLevel: 'L3', drawingTitle: 'T' });
    const e2 = await svc.updateDrawing(companyId, projectId, a.id, { floorOrLevel: '' } as never);
    expect(e2.floorOrLevel).toBeUndefined();
    expect(e2).toMatchObject({ discipline: 'ST', originator: 'New Person' });
    await expect(svc.updateDrawing(companyId, projectId, a.id, {} as never)).rejects.toThrow('Provide at least one field');
  });
});
