import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { SubcontractorRfiAccessService } from './subcontractor-rfi-access.service';

// Which RFIs and issues a subcontractor may open. Opt-in against a DISPOSABLE database with the base schema:
//   DRAWING_DB_TEST_URL=postgres://postgres:scratch@localhost/req_scratch
const URL_ = process.env.DRAWING_DB_TEST_URL;
const d = URL_ ? describe : describe.skip;

d('subcontractor record visibility (real database)', () => {
  let sql: postgres.Sql;
  let access: SubcontractorRfiAccessService;
  const company = randomUUID(); const project = randomUUID(); const otherProject = randomUUID();
  const me = randomUUID(); const rival = randomUUID(); const main = randomUUID();
  const rfi = { mine: randomUUID(), rival: randomUUID(), main: randomUUID() };
  const issue = { mine: randomUUID(), rival: randomUUID() };
  const user = { companyId: company, id: me };

  beforeAll(async () => {
    sql = postgres(URL_!, { transform: postgres.camel, max: 2, onnotice: () => undefined });
    access = new SubcontractorRfiAccessService({
      withTenant: (_c: string, fn: (s: postgres.Sql) => Promise<unknown>) => fn(sql),
    } as never);
    await sql`INSERT INTO companies (id, name, slug) VALUES (${company}, ${'sv-' + company}, ${'sv-' + company})`;
    for (const id of [me, rival, main]) {
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active)
                VALUES (${id}, ${company}, ${'sv-' + id}, 'S', 'V', 'project_engineer', true)`;
    }
    for (const id of [project, otherProject]) {
      await sql`INSERT INTO projects (id, company_id, name, code, created_by) VALUES (${id}, ${company}, 'SV', ${id.slice(0, 8)}, ${main})`;
    }
    const addRfi = (id: string, by: string, slot: string, n: number) => sql`
      INSERT INTO rfis (id, company_id, project_id, rfi_number, subject, question, created_by, raised_by_organization_slot)
      VALUES (${id}, ${company}, ${project}, ${'SV-' + n}, 's', 'q', ${by}, ${slot})`;
    await addRfi(rfi.mine, me, 'subcontractor', 1);
    await addRfi(rfi.rival, rival, 'subcontractor', 2);
    await addRfi(rfi.main, main, 'main_contractor', 3);
    const addIssue = (id: string, by: string, n: number) => sql`
      INSERT INTO issues (id, company_id, project_id, issue_number, issue_type, title, created_by)
      VALUES (${id}, ${company}, ${project}, ${'SV-' + n}, 'defect', 't', ${by})`;
    await addIssue(issue.mine, me, 1);
    await addIssue(issue.rival, rival, 2);
  });

  afterAll(async () => {
    await sql`DELETE FROM rfis WHERE company_id = ${company}`;
    await sql`DELETE FROM issues WHERE company_id = ${company}`;
    await sql`DELETE FROM projects WHERE company_id = ${company}`;
    await sql`DELETE FROM users WHERE company_id = ${company}`;
    await sql`DELETE FROM companies WHERE id = ${company}`;
    await sql.end();
  });

  it('shows own and main-contractor RFIs, never another subcontractor\'s', async () => {
    await expect(access.canViewRfi(user, project, rfi.mine)).resolves.toBe(true);
    await expect(access.canViewRfi(user, project, rfi.main)).resolves.toBe(true);
    await expect(access.canViewRfi(user, project, rfi.rival)).resolves.toBe(false);
  });

  it('shows only issues the subcontractor raised', async () => {
    await expect(access.canViewIssue(user, project, issue.mine)).resolves.toBe(true);
    await expect(access.canViewIssue(user, project, issue.rival)).resolves.toBe(false);
  });

  it('matches nothing across projects or for a malformed id', async () => {
    await expect(access.canViewRfi(user, otherProject, rfi.mine)).resolves.toBe(false);
    await expect(access.canViewIssue(user, otherProject, issue.mine)).resolves.toBe(false);
    await expect(access.canViewRfi(user, project, 'not-a-uuid')).resolves.toBe(false);
    await expect(access.canViewIssue(user, project, issue.mine.replace(/-/g, ''))).resolves.toBe(false);
  });
});
