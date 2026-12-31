/**
 * Real-PostgreSQL proof that no row-level-security policy fails on an EMPTY company setting (migrations 144, 145).
 * DISPOSABLE DATABASE ONLY: skipped unless REQ_PG_URL (runtime role app_user) and REQ_PG_ADMIN_URL (owner role)
 * are set and the database name contains "scratch" or "test".
 *
 * After a withTenant() transaction, a pooled connection reports app.current_company_id as '' (not NULL), see
 * migration 052 step 4. A policy that casts it to uuid without the CASE guard then breaks every later query on
 * that connection that has no company, system-bypass ones included. The pool has ONE connection, so reuse is certain.
 */
import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { DatabaseService } from './database.service';
import { HELD_MIGRATION_NUMBERS } from './migration-selection';

const RT = process.env.REQ_PG_URL; const ADM = process.env.REQ_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;

const TABLES_145 = [
  'ai_usage_log', 'bim_element_status_history', 'document_external_shares', 'email_integrations', 'email_messages',
  'gis_prep_jobs', 'mail_accounts', 'notification_email_deliveries', 'notification_whatsapp_deliveries',
  'progress_report_shares', 'project_join_requests', 'project_organization_members', 'risk_assessment_history',
  'site_drawing_import_batches', 'today_deferrals', 'today_reminders_sent', 'user_ai_connections',
  'webhook_deliveries', 'webhook_endpoints', 'workforce_agent_enrollment_codes', 'zone_progress', 'zone_progress_history',
];

// Tables of HELD migrations, which other suites create in the shared test database. Their files still have the
// unguarded form; the exemption ends when the number leaves HELD_MIGRATION_NUMBERS, so a release must add the guard.
const HELD_UNGUARDED: Record<number, string[]> = {
  128: ['site_drawing_package_categories', 'site_drawing_packages'],
  139: ['mail_intake_connections', 'mail_intake_addresses', 'mail_intake_items'],
};
const exempt = new Set(Object.entries(HELD_UNGUARDED).filter(([n]) => HELD_MIGRATION_NUMBERS.has(Number(n))).flatMap(([, t]) => t));

d('tenant policies with an empty company setting (real PostgreSQL)', () => {
  let rt: postgres.Sql; let adm: postgres.Sql; let db: DatabaseService;
  const tenant = () => ({ company: randomUUID(), user: randomUUID(), project: randomUUID() });
  const a = tenant(); const b = tenant();

  const reuseConnection = async () => {
    await db.withTenant(a.company, (sql) => sql`SELECT 1`);
    const [s] = await rt`SELECT current_setting('app.current_company_id', true) AS v`;
    expect(s.v).toBe('');
  };

  beforeAll(async () => {
    rt = postgres(RT!, { max: 1, onnotice: () => {}, transform: postgres.camel });
    adm = postgres(ADM!, { max: 1, onnotice: () => {}, transform: postgres.camel });
    db = new DatabaseService(rt);
    for (const t of [a, b]) {
      await adm`INSERT INTO companies (id, name, slug) VALUES (${t.company}, 'Guard', ${'guard-' + t.company})`;
      await adm`INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
                VALUES (${t.user}, ${t.company}, ${t.user + '@m4os.test'}, 'G', 'T', 'company_admin')`;
      await adm`INSERT INTO projects (id, company_id, name, created_by) VALUES (${t.project}, ${t.company}, 'P', ${t.user})`;
      await adm`INSERT INTO gis_prep_jobs (company_id, project_id, profile, source_filename, source_storage_key, settings, created_by)
                VALUES (${t.company}, ${t.project}, 'bdms_building', 'a.dxf', 'k', '{}', ${t.user})`;
      await adm`INSERT INTO project_join_requests (company_id, project_id, user_id) VALUES (${t.company}, ${t.project}, ${t.user})`;
    }
  });

  afterAll(async () => {
    for (const { company } of [a, b]) {
      await adm`DELETE FROM project_join_requests WHERE company_id = ${company}`;
      await adm`DELETE FROM gis_prep_jobs WHERE company_id = ${company}`;
      await adm`DELETE FROM projects WHERE company_id = ${company}`;
      await adm`DELETE FROM users WHERE company_id = ${company}`;
      await adm`DELETE FROM companies WHERE id = ${company}`;
    }
    await rt.end(); await adm.end();
  });

  it('runs as a role that row-level security applies to', async () => {
    const [r] = await rt`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  // Covers every table, future ones included: a new policy must copy the CASE form of migration 052.
  it('no policy in the database casts the company setting without the empty guard', async () => {
    const rows = await adm<{ tablename: string; policyname: string; expr: string }[]>`
      SELECT tablename, policyname, e.expr FROM pg_policies, LATERAL (VALUES (qual), (with_check)) AS e(expr)
      WHERE schemaname = 'public' AND e.expr LIKE '%app.current_company_id%'`;
    expect(rows.length).toBeGreaterThan(TABLES_145.length);
    const guarded = /^\(*\s*CASE\s+WHEN \(current_setting\('app\.current_company_id'::text, true\) = ''::text\) THEN false\s+ELSE /;
    expect(rows.filter((r) => !exempt.has(r.tablename) && !guarded.test(r.expr)).map((r) => `${r.tablename}.${r.policyname}`).sort()).toEqual([]);
  });

  it('the 22 policies are word for word the standard tenant rule, so the isolation checks below hold for each', async () => {
    const quals = await adm<{ tablename: string; cmd: string; permissive: string; qual: string; withCheck: string | null }[]>`
      SELECT tablename, cmd, permissive, qual, with_check FROM pg_policies
      WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND tablename IN ${adm([...TABLES_145, 'projects'])}`;
    const { tablename: _t, ...standard } = quals.find((q) => q.tablename === 'projects')!;
    expect(quals).toHaveLength(TABLES_145.length + 1);
    for (const { tablename, ...rule } of quals) expect({ tablename, ...rule }).toEqual({ tablename, ...standard });
  });

  it.each(TABLES_145)('%s: readable on a reused connection; nothing visible without a company', async (table) => {
    await reuseConnection();
    const [none] = await rt`SELECT count(*)::int AS n FROM ${rt(table)}`;
    expect(none.n).toBe(0);
    await expect(db.withSystemBypass((sql) => sql`SELECT count(*)::int AS n FROM ${sql(table)}`)).resolves.toHaveLength(1);
  });

  // project_join_requests has no system_bypass policy, so system scope sees none of its rows; 145 does not change that.
  it.each([
    ['gis_prep_jobs', [a.company, b.company].sort()],
    ['project_join_requests', []],
  ])('%s: a tenant sees only its own rows, and system scope is as before', async (table, system) => {
    const companies = (sql: postgres.TransactionSql) =>
      sql<{ companyId: string }[]>`SELECT company_id FROM ${sql(table)} WHERE company_id IN ${sql([a.company, b.company])}`
        .then((r) => r.map((x) => x.companyId).sort());
    await reuseConnection();
    expect(await db.withTenant(a.company, companies)).toEqual([a.company]);
    expect(await db.withTenant(b.company, companies)).toEqual([b.company]);
    expect(await db.withSystemBypass(companies)).toEqual(system);
  });

  it('a tenant can neither change nor insert rows of another company, and neither can a session with no company', async () => {
    const changed = await db.withTenant(a.company, (sql) => sql`UPDATE gis_prep_jobs SET source_filename = 'x' WHERE company_id = ${b.company} RETURNING id`);
    expect(changed).toHaveLength(0);
    const insertForB = (sql: postgres.Sql | postgres.TransactionSql) =>
      sql`INSERT INTO gis_prep_jobs (company_id, project_id, profile, source_filename, source_storage_key, settings, created_by)
          VALUES (${b.company}, ${b.project}, 'bdms_building', 'a.dxf', 'k', '{}', ${b.user})`;
    await expect(db.withTenant(a.company, insertForB)).rejects.toThrow(/row-level security/);
    await expect(insertForB(rt)).rejects.toThrow(/row-level security/);
  });
});
