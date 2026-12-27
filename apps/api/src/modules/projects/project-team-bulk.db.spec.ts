import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ProjectsService } from './projects.service';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

// Bulk team management against a real database. Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Project team bulk actions (real database)', () => {
  let sql: postgres.Sql;
  let svc: ProjectsService;
  const company = randomUUID(); const other = randomUUID();
  const ids = { admin: randomUUID(), a: randomUUID(), b: randomUUID(), sub: randomUUID(), lead: randomUUID(), inactive: randomUUID(), foreign: randomUUID() };
  let project: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const user = (id: string, c: string, role: string, active = true) => sql`
    INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active)
    VALUES (${id}, ${c}, ${id + '@t.co'}, ${'F' + id.slice(0, 4)}, 'L', ${role}, ${active})`;
  const members = async () => Object.fromEntries((await sql`SELECT user_id, role FROM project_members WHERE project_id = ${project}`).map((r) => [r.userId, r.role]));
  const slots = async () => Object.fromEntries((await sql`SELECT user_id, slot FROM project_organization_members WHERE project_id = ${project}`).map((r) => [r.userId, r.slot]));

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    for (const c of [company, other]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await user(ids.admin, company, 'super_admin');
    await user(ids.a, company, 'bim_coordinator');
    await user(ids.b, company, 'civil_engineer');
    await user(ids.sub, company, 'sub_civil_engineer');
    await user(ids.lead, company, 'bim_manager');
    await user(ids.inactive, company, 'civil_engineer', false);
    await user(ids.foreign, other, 'engineering_manager');
    project = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${project}, ${company}, 'P', ${ids.admin})`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${project}, ${ids.lead}, ${company}, 'project_lead')`;
    svc = new ProjectsService(db, {} as never, { resolveUrls: async (x: unknown) => x, resolveUrl: async (x: unknown) => x } as never, {} as never, sessionInvalidationOff());
  });
  afterAll(async () => {
    try {
      for (const c of [company, other]) {
        await sql`DELETE FROM project_organization_members WHERE company_id = ${c}`;
        await sql`DELETE FROM project_members WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('adds several people with their organization in one action; subcontractor staff always join as subcontractor', async () => {
    const r = await svc.bulkAddMembers(company, project, ids.admin, { userIds: [ids.a, ids.b, ids.sub], organizationSlot: 'main_contractor' });
    expect(r).toMatchObject({ added: 3, alreadyMembers: 0, organizationSlot: 'main_contractor' });
    const m = await members();
    expect(m[ids.a]).toBe('viewer'); expect(m[ids.b]).toBe('viewer'); expect(m[ids.sub]).toBe('subcontractor');
    expect(await slots()).toMatchObject({ [ids.a]: 'main_contractor', [ids.b]: 'main_contractor', [ids.sub]: 'main_contractor' });
  });

  it('never creates a duplicate and never changes an existing member role (a Project Lead stays a lead)', async () => {
    const r = await svc.bulkAddMembers(company, project, ids.admin, { userIds: [ids.lead, ids.a], role: 'viewer', organizationSlot: 'pmc' });
    expect(r).toMatchObject({ added: 0, alreadyMembers: 2 });
    expect((await members())[ids.lead]).toBe('project_lead');
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM project_members WHERE project_id = ${project}`;
    expect(n).toBe(4);
    expect(await slots()).toMatchObject({ [ids.lead]: 'pmc', [ids.a]: 'pmc' }); // moved, still one slot per person
  });

  it('rejects the whole request for an inactive person, another company, or a bad slot, leaving nothing half-applied', async () => {
    const before = await members();
    await expect(svc.bulkAddMembers(company, project, ids.admin, { userIds: [ids.inactive, ids.b] })).rejects.toThrow(/not found as active/);
    await expect(svc.bulkAddMembers(company, project, ids.admin, { userIds: [ids.foreign] })).rejects.toThrow(/not found as active/);
    await expect(svc.bulkAddMembers(company, project, ids.admin, { userIds: [ids.b], organizationSlot: 'nonsense' })).rejects.toThrow();
    expect(await members()).toEqual(before);
  });

  it('sets, then clears, the organization of several members; non-members are refused', async () => {
    expect(await svc.bulkSetOrganization(company, project, ids.admin, [ids.a, ids.b], 'client')).toMatchObject({ updated: 2, slot: 'client' });
    expect(await slots()).toMatchObject({ [ids.a]: 'client', [ids.b]: 'client' });
    expect(await svc.bulkSetOrganization(company, project, ids.admin, [ids.a, ids.b], null)).toMatchObject({ updated: 2 });
    expect((await slots())[ids.a]).toBeUndefined();
    await expect(svc.bulkSetOrganization(company, project, ids.admin, [ids.a, ids.foreign], 'client')).rejects.toThrow(/already be a member/);
  });
});
