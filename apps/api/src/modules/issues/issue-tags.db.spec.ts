import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { IssuesService } from './issues.service';
import { CapturesService } from '../captures/captures.service';
import type { CreateIssueDto } from './dto/create-issue.dto';

// Tags are TEXT[] columns. They used to be sent as JSON text ('["a","b"]'),
// which Postgres rejects as a malformed array, so any issue or photo saved
// with tags failed. Against a real database. Opt-in on a DISPOSABLE database:
// DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Issue and capture tags (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID();
  const userId = randomUUID();
  const projectId = randomUUID();

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    paginate: (rows: unknown[]) => ({ data: rows }),
  } as never;
  const noop = { create: jest.fn(), emitEvent: jest.fn(), recalc: jest.fn(), ingestIssue: jest.fn().mockResolvedValue(undefined) };
  const issues = new IssuesService(db, noop as never, noop as never, {} as never, noop as never, noop as never, {} as never, {} as never);
  const captures = new CapturesService(db, {} as never, {} as never, {} as never, {} as never);

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 3, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
              VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'Tag', 'Tester', 'super_admin')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'Tags', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM issue_activities WHERE company_id = ${companyId}`;
      await sql`DELETE FROM issues WHERE company_id = ${companyId}`;
      await sql`DELETE FROM captures WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('creates an issue with tags, then replaces them, and keeps them when tags are not sent', async () => {
    const dto = {
      issueType: 'defect', title: 'Cracked tile', discipline: 'ARC', deadline: new Date(Date.now() + 86_400_000).toISOString(),
      tags: ['tiles', 'level 2'],
    } as unknown as CreateIssueDto;
    const issue = await issues.create(companyId, projectId, userId, dto);
    expect(issue.tags).toEqual(['tiles', 'level 2']);

    const updated = await issues.update(companyId, projectId, issue.id, userId, { tags: ['grout'] } as never);
    expect(updated.tags).toEqual(['grout']);

    const kept = await issues.update(companyId, projectId, issue.id, userId, { title: 'Cracked tile, east' } as never);
    expect(kept.tags).toEqual(['grout']);
  });

  it('creates an issue with no tags as an empty list', async () => {
    const dto = { issueType: 'defect', title: 'No tags', discipline: 'ARC', deadline: new Date(Date.now() + 86_400_000).toISOString() } as unknown as CreateIssueDto;
    const issue = await issues.create(companyId, projectId, userId, dto);
    expect(issue.tags).toEqual([]);
  });

  it('replaces a photo\'s tags', async () => {
    const [cap] = await sql`
      INSERT INTO captures (company_id, project_id, captured_by, capture_type, captured_at, original_key, original_size_bytes, original_mime_type)
      VALUES (${companyId}, ${projectId}, ${userId}, 'photo_standard', NOW(), ${`${companyId}/${projectId}/captures/a.jpg`}, 10, 'image/jpeg')
      RETURNING id`;
    const updated = await captures.update(companyId, projectId, cap.id as string, { tags: ['facade', 'crack'] } as never) as { tags: string[] };
    expect(updated.tags).toEqual(['facade', 'crack']);
  });
});
