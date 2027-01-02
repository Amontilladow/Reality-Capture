import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ExternalAccessService } from './external-access.service';
import { ProjectsService } from '../../modules/projects/projects.service';

// The access lookup and the super admin's save, against a real database (disposable: DRAWING_DB_TEST_URL).
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Module access per outside company (real database)', () => {
  let sql: postgres.Sql;
  const company = randomUUID(); const pid = randomUUID(); const admin = randomUUID();
  const db = { withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  const access = new ExternalAccessService(db);
  const projects = new ProjectsService(db, {} as never, { resolveUrls: async () => new Map() } as never, {} as never, {} as never);
  const as = (id: string, companyRole: string) => ({ id, companyId: company, companyRole }) as never;

  const person = async (role: string) => {
    const id = randomUUID();
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${id}, ${company}, ${id + '@t.co'}, 'A', 'B', ${role})`;
    return id;
  };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${company}, ${'t-' + company}, ${'t-' + company})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${admin}, ${company}, ${admin + '@t.co'}, 'S', 'A', 'super_admin')`;
    await sql`INSERT INTO projects (id, company_id, name, code, created_by) VALUES (${pid}, ${company}, 'P', ${pid.slice(0, 8)}, ${admin})`;
  });
  afterAll(async () => { await sql.end(); });

  it('uses the defaults until the super admin chooses, then the saved choice', async () => {
    const pmc = await person('pmc_civil_engineer');
    await expect(access.forUser(as(pmc, 'pmc_civil_engineer'), pid)).resolves.toEqual({ slot: 'pmc', modules: { rfis: 'write' } });
    await projects.setModuleAccess(company, pid, 'pmc', { rfis: 'read', drawings: 'write' });
    await expect(access.forUser(as(pmc, 'pmc_civil_engineer'), pid)).resolves.toEqual({ slot: 'pmc', modules: { rfis: 'read', drawings: 'write' } });
  });

  it('saves the cost consultant slot and refuses more than a slot may be given', async () => {
    await projects.setModuleAccess(company, pid, 'cost_consultant', { reports: 'read' });
    const qs = await person('quantity_surveyor');
    await expect(access.forUser(as(qs, 'quantity_surveyor'), pid)).resolves.toEqual({ slot: 'cost_consultant', modules: { reports: 'read' } });
    await expect(projects.setModuleAccess(company, pid, 'subcontractor', { bim: 'read' })).rejects.toThrow('cannot be set');
    await expect(projects.setModuleAccess(company, pid, 'main_contractor', {})).rejects.toThrow('not limited');
  });

  it('follows the assigned company, and never lets a contractor slot free an outside position', async () => {
    const engineer = await person('civil_engineer');
    await expect(access.forUser(as(engineer, 'civil_engineer'), pid)).resolves.toBeNull();
    await sql`INSERT INTO project_organization_members (project_id, company_id, slot, user_id, added_by) VALUES (${pid}, ${company}, 'client', ${engineer}, ${admin})`;
    await expect(access.forUser(as(engineer, 'civil_engineer'), pid)).resolves.toEqual({ slot: 'client', modules: {} });
    const client = await person('client_representative');
    await sql`INSERT INTO project_organization_members (project_id, company_id, slot, user_id, added_by) VALUES (${pid}, ${company}, 'main_contractor', ${client}, ${admin})`;
    await expect(access.forUser(as(client, 'client_representative'), pid)).resolves.toEqual({ slot: 'client', modules: {} });
  });
});
