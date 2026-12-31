/**
 * Real-PostgreSQL proof that the CAD lease sweep and the CAD agent token check work on a REUSED pooled connection
 * (migration 144). DISPOSABLE DATABASE ONLY: skipped unless REQ_PG_URL (runtime role app_user) and
 * REQ_PG_ADMIN_URL (owner role) are set and the database name contains "scratch" or "test".
 *
 * After any withTenant() transaction, PostgreSQL reports app.current_company_id as '' (not NULL) on that
 * connection. The CAD policies of migration 129 cast it to uuid unguarded, so every later system-bypass query
 * failed with: invalid input syntax for type uuid: "". The pool here has ONE connection, so reuse is certain.
 */
import postgres from 'postgres';
import { randomUUID } from 'crypto';
import type { ExecutionContext } from '@nestjs/common';
import { int8AsNumber } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';
import { CadAgentAuthGuard } from './cad-agent-auth.guard';
import { CadJobsService } from './cad-jobs.service';
import { sha256Hex } from './cad-tokens';

const RT = process.env.REQ_PG_URL; const ADM = process.env.REQ_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;
const CAD_TABLES = ['cad_agent_enrollment_codes', 'cad_agents', 'cad_jobs', 'cad_job_events'] as const;

d('CAD lease sweep on a reused connection (real PostgreSQL)', () => {
  let rt: postgres.Sql; let adm: postgres.Sql; let db: DatabaseService; let jobs: CadJobsService;
  const tokenA = `cad_${randomUUID()}${randomUUID()}`;
  const tenant = () => ({ company: randomUUID(), user: randomUUID(), project: randomUUID(), agent: randomUUID(), job: randomUUID() });
  const a = tenant(); const b = tenant();

  /** Runs one ordinary tenant transaction, which leaves the company setting as '' on the only connection. */
  const reuseConnection = async () => {
    await db.withTenant(a.company, (sql) => sql`SELECT 1`);
    const [s] = await rt`SELECT current_setting('app.current_company_id', true) AS v`;
    expect(s.v).toBe('');
  };

  beforeAll(async () => {
    rt = postgres(RT!, { max: 1, onnotice: () => {}, transform: postgres.camel, types: { bigint: int8AsNumber } }) as unknown as postgres.Sql;
    adm = postgres(ADM!, { max: 1, onnotice: () => {}, transform: postgres.camel });
    db = new DatabaseService(rt);
    jobs = new CadJobsService(db, {} as never, {} as never);
    jest.spyOn((jobs as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
    for (const [t, tokenHash] of [[a, sha256Hex(tokenA)], [b, sha256Hex(randomUUID())]] as const) {
      await adm`INSERT INTO companies (id, name, slug) VALUES (${t.company}, 'CAD sweep', ${'cad-sweep-' + t.company})`;
      await adm`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
                VALUES (${t.user}, ${t.company}, ${t.user + '@m4os.test'}, 'C', 'S', 'company_admin')`;
      await adm`INSERT INTO projects (id, company_id, name, created_by) VALUES (${t.project}, ${t.company}, 'P', ${t.user})`;
      await adm`INSERT INTO cad_agents (id, company_id, name, token_hash) VALUES (${t.agent}, ${t.company}, 'WS', ${tokenHash})`;
      await adm`INSERT INTO cad_agent_enrollment_codes (company_id, code_hash, created_by, expires_at)
                VALUES (${t.company}, ${sha256Hex(randomUUID())}, ${t.user}, now() + interval '1 hour')`;
      await adm`INSERT INTO cad_jobs (id, company_id, project_id, source_output_path, source_filename, source_storage_key)
                VALUES (${t.job}, ${t.company}, ${t.project}, 'output/F.dxf', 'F.dxf', 'k/F.dxf')`;
      await adm`INSERT INTO cad_job_events (company_id, job_id, event_type) VALUES (${t.company}, ${t.job}, 'CREATED')`;
    }
  });

  afterAll(async () => {
    for (const { company } of [a, b]) {
      await adm`DELETE FROM cad_jobs WHERE company_id = ${company}`;
      await adm`DELETE FROM projects WHERE company_id = ${company}`;
      await adm`DELETE FROM cad_agent_enrollment_codes WHERE company_id = ${company}`;
      await adm`DELETE FROM users WHERE company_id = ${company}`;
      await adm`DELETE FROM companies WHERE id = ${company}`;
    }
    await rt.end(); await adm.end();
  });

  it('runs as a role that row-level security applies to', async () => {
    const [r] = await rt`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('returns an expired job to the queue, and fails one on its last attempt, across companies', async () => {
    await adm`UPDATE cad_jobs SET status = 'CONVERTING', agent_id = ${a.agent}, attempt = 1, lease_token = gen_random_uuid(),
              lease_expires_at = now() - interval '1 min' WHERE id = ${a.job}`;
    await adm`UPDATE cad_jobs SET status = 'CLAIMED', agent_id = ${b.agent}, attempt = max_attempts, lease_token = gen_random_uuid(),
              lease_expires_at = now() - interval '1 min' WHERE id = ${b.job}`;
    await adm`UPDATE cad_agents SET current_job_id = ${a.job} WHERE id = ${a.agent}`;
    await reuseConnection();

    const swept = await jobs.sweep();
    expect(swept.find((r) => r.jobId === a.job)).toEqual({ jobId: a.job, companyId: a.company, action: 'LEASE_EXPIRED->WAITING' });
    expect(swept.find((r) => r.jobId === b.job)).toEqual({ jobId: b.job, companyId: b.company, action: 'LEASE_EXPIRED->FAILED' });

    const rows = await adm`SELECT id, status, agent_id, lease_token FROM cad_jobs WHERE id IN ${adm([a.job, b.job])}`;
    expect(rows.find((r) => r.id === a.job)).toMatchObject({ status: 'WAITING', agentId: null, leaseToken: null });
    expect(rows.find((r) => r.id === b.job)).toMatchObject({ status: 'FAILED', agentId: null, leaseToken: null });
    const [agent] = await adm`SELECT current_job_id FROM cad_agents WHERE id = ${a.agent}`;
    expect(agent.currentJobId).toBeNull();
    const [ev] = await adm`SELECT count(*)::int AS n FROM cad_job_events WHERE job_id = ${a.job} AND event_type = 'LEASE_EXPIRED'`;
    expect(ev.n).toBe(1);
  });

  it('authenticates a workstation token', async () => {
    await reuseConnection();
    const request: Record<string, unknown> = { headers: { authorization: `Bearer ${tokenA}` } };
    const ctx = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    await expect(new CadAgentAuthGuard(db).canActivate(ctx)).resolves.toBe(true);
    expect(request.cadAgent).toMatchObject({ agentId: a.agent, companyId: a.company });
  });

  it.each(CAD_TABLES)('%s: no context sees nothing, a tenant sees only its own rows, system scope sees both', async (table) => {
    const companies = (sql: postgres.Sql | postgres.TransactionSql) =>
      sql<{ companyId: string }[]>`SELECT DISTINCT company_id FROM ${sql(table)} WHERE company_id IN ${sql([a.company, b.company])}`
        .then((r) => r.map((x) => x.companyId).sort());
    await reuseConnection();
    expect(await companies(rt)).toEqual([]);
    expect(await db.withTenant(a.company, companies)).toEqual([a.company]);
    expect(await db.withTenant(b.company, companies)).toEqual([b.company]);
    expect(await db.withSystemBypass(companies)).toEqual([a.company, b.company].sort());
  });

  it('a tenant can neither change nor insert rows of another company', async () => {
    const changed = await db.withTenant(a.company, (sql) => sql`UPDATE cad_jobs SET priority = 9 WHERE id = ${b.job} RETURNING id`);
    expect(changed).toHaveLength(0);
    const insertForB = (sql: postgres.Sql | postgres.TransactionSql) =>
      sql`INSERT INTO cad_job_events (company_id, job_id, event_type) VALUES (${b.company}, ${b.job}, 'X')`;
    await expect(db.withTenant(a.company, insertForB)).rejects.toThrow(/row-level security/);
    await expect(insertForB(rt)).rejects.toThrow(/row-level security/);
  });
});
