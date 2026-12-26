import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { IssuesService } from '../issues/issues.service';
import { QaqcService } from '../qaqc/qaqc.service';

// Release compatibility for migration 138: the website in production before it sends no `origin`, so photos it
// uploads on issues and QA/QC records must be recognised when they are linked. Against a real database. Opt-in on a
// DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Evidence photos from a client that sends no origin (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID();
  const userId = randomUUID();
  const otherId = randomUUID();
  const projectId = randomUUID();
  let issueId: string;
  let qaqcId: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const issues = new IssuesService(db, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const qaqc = new QaqcService(db, {} as never, {} as never, {} as never);

  // A capture exactly as the old website registered it: no origin, so the column default 'site'.
  async function oldUpload(title: string | null, { by = userId, ageMinutes = 0 } = {}) {
    const [row] = await sql`
      INSERT INTO captures (company_id, project_id, captured_by, capture_type, title, captured_at, original_key,
                            original_size_bytes, original_mime_type, status, created_at)
      VALUES (${companyId}, ${projectId}, ${by}, 'photo_standard', ${title}, NOW(), ${randomUUID()}, 1, 'image/jpeg',
              'ready', NOW() - ${ageMinutes} * INTERVAL '1 minute')
      RETURNING id`;
    return row.id as string;
  }
  const origin = async (id: string) => (await sql`SELECT origin FROM captures WHERE id = ${id}`)[0].origin;
  const toIssue = (id: string) => issues.addCapture(companyId, projectId, issueId, userId, id);
  const toQaqc = (id: string) => qaqc.linkCapture(companyId, projectId, qaqcId, userId, { captureId: id });

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 3, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'e-' + companyId}, ${'e-' + companyId})`;
    for (const id of [userId, otherId]) {
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
                VALUES (${id}, ${companyId}, ${id + '@e.co'}, 'Ev', 'Tester', 'super_admin')`;
    }
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Ev', ${userId})`;
    [{ id: issueId }] = await sql<{ id: string }[]>`
      INSERT INTO issues (company_id, project_id, created_by, issue_type, title)
      VALUES (${companyId}, ${projectId}, ${userId}, 'defect', 'Crack') RETURNING id`;
    [{ id: qaqcId }] = await sql<{ id: string }[]>`
      INSERT INTO qaqc_records (company_id, project_id, record_type, record_number, subject, description, discipline, issued_by)
      VALUES (${companyId}, ${projectId}, 'ncr', 'NCR-1', 'Slab', 'Slab', 'structural', ${userId}) RETURNING id`;
  });
  afterAll(async () => {
    try {
      for (const t of ['issue_activities', 'issues', 'qaqc_records', 'captures', 'projects', 'users']) {
        await sql`DELETE FROM ${sql(t)} WHERE company_id = ${companyId}`;
      }
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('keeps issue form and QA/QC form and record page photos out of the library', async () => {
    const issuePhoto = await oldUpload('Evidence: Crack');
    const formPhoto = await oldUpload('Evidence: Slab');
    const pagePhoto = await oldUpload(null);
    await toIssue(issuePhoto);
    await toQaqc(formPhoto);
    await toQaqc(pagePhoto);
    expect(await origin(issuePhoto)).toBe('issue_evidence');
    expect(await origin(formPhoto)).toBe('qaqc_evidence');
    expect(await origin(pagePhoto)).toBe('qaqc_evidence');
  });

  it('leaves a site photo, an older photo and someone else\'s photo in the library when attached', async () => {
    const sitePhoto = await oldUpload('North elevation');
    const older = await oldUpload('Evidence: Crack', { ageMinutes: 30 });
    const olderUntitled = await oldUpload(null, { ageMinutes: 30 });
    const theirs = await oldUpload(null, { by: otherId });
    await toIssue(sitePhoto);
    await toIssue(older);
    await toQaqc(olderUntitled);
    await toQaqc(theirs);
    for (const id of [sitePhoto, older, olderUntitled, theirs]) expect(await origin(id)).toBe('site');
  });
});
