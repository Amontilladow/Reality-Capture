import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ProjectAccessService } from '../../common/authorization/project-access.service';

// Who can be handed work on a project, against a real database. Opt-in on a DISPOSABLE database:
// DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Assignable project members (real database)', () => {
  let sql: postgres.Sql;
  const companyA = randomUUID(); const companyB = randomUUID();
  const ids = {
    lead: randomUUID(), manager: randomUUID(), member: randomUUID(), granted: randomUUID(),
    outsider: randomUUID(), inactiveMember: randomUUID(), invitee: randomUUID(), otherCompany: randomUUID(),
  };
  let projectA: string; let projectB: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const access = new ProjectAccessService(db, { get: () => undefined } as never);

  const user = (id: string, company: string, role: string, extra: { active?: boolean; token?: string | null } = {}) => sql`
    INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active, invitation_token)
    VALUES (${id}, ${company}, ${id + '@t.co'}, ${'F' + id.slice(0, 4)}, 'L', ${role}, ${extra.active ?? true}, ${extra.token ?? null})`;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    for (const c of [companyA, companyB]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await user(ids.lead, companyA, 'super_admin');
    await user(ids.manager, companyA, 'engineering_manager');          // all-projects role, not a member
    await user(ids.member, companyA, 'bim_coordinator');               // plain member
    await user(ids.granted, companyA, 'architect');                    // not a member, holds an explicit grant
    await user(ids.outsider, companyA, 'bim_manager');                 // no link to the project at all
    await user(ids.inactiveMember, companyA, 'civil_engineer', { active: false });
    await user(ids.invitee, companyA, 'client_representative', { token: 'pending-token' });
    await user(ids.otherCompany, companyB, 'engineering_manager');
    projectA = randomUUID(); projectB = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectA}, ${companyA}, 'A', ${ids.lead})`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectB}, ${companyB}, 'B', ${ids.otherCompany})`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${ids.lead}, ${companyA}, 'project_lead')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${ids.member}, ${companyA}, 'viewer')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${ids.inactiveMember}, ${companyA}, 'viewer')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${ids.invitee}, ${companyA}, 'viewer')`;
    await sql`INSERT INTO project_permission_grants (project_id, user_id, company_id, permission, granted_by)
              SELECT ${projectA}, ${ids.granted}, ${companyA}, e.v::project_permission_enum, ${ids.lead}
              FROM (SELECT (enum_range(NULL::project_permission_enum))[1]::text AS v) e`;
  });
  afterAll(async () => {
    try {
      for (const c of [companyA, companyB]) {
        await sql`DELETE FROM project_permission_grants WHERE company_id = ${c}`;
        await sql`DELETE FROM project_members WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('offers members, all-projects roles and explicit grants, and nobody else', async () => {
    const list = (await access.listAssignableUsers(companyA, projectA)).map((r) => r.userId as string).sort();
    expect(list).toEqual([ids.lead, ids.manager, ids.member, ids.granted].sort());
  });

  it('never offers an inactive person, an unaccepted invitation, a user with no link to the project, or another company', async () => {
    const list = (await access.listAssignableUsers(companyA, projectA)).map((r) => r.userId as string);
    for (const id of [ids.inactiveMember, ids.invitee, ids.outsider, ids.otherCompany]) expect(list).not.toContain(id);
  });

  it('shows the project role for members and the company role for everyone else', async () => {
    const byId = new Map((await access.listAssignableUsers(companyA, projectA)).map((r) => [r.userId as string, r.role as string]));
    expect(byId.get(ids.lead)).toBe('project_lead');
    expect(byId.get(ids.member)).toBe('viewer');
    expect(byId.get(ids.manager)).toBe('engineering_manager');
  });

  it('isAssignableUser agrees with the list (this is the server-side check used when assigning)', async () => {
    expect(await access.isAssignableUser(companyA, projectA, ids.manager)).toBe(true);
    expect(await access.isAssignableUser(companyA, projectA, ids.granted)).toBe(true);
    expect(await access.isAssignableUser(companyA, projectA, ids.outsider)).toBe(false);
    expect(await access.isAssignableUser(companyA, projectA, ids.inactiveMember)).toBe(false);
    expect(await access.isAssignableUser(companyA, projectA, 'not-a-uuid')).toBe(false);
  });

  it("another company's project and malformed ids return nothing", async () => {
    expect(await access.listAssignableUsers(companyA, projectB)).toEqual([]);
    expect(await access.listAssignableUsers(companyA, 'nope')).toEqual([]);
  });
});
