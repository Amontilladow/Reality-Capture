/**
 * Real-PostgreSQL proof that tenant row-level security survives a REUSED pooled connection (migrations 052, 144, 145).
 * DISPOSABLE DATABASE ONLY: skipped unless REQ_PG_URL (runtime role app_user) and REQ_PG_ADMIN_URL (owner role) are
 * set and the database name contains "scratch" or "test".
 *
 * After any withTenant() transaction, PostgreSQL reports app.current_company_id as '' (not NULL) on that connection.
 * A policy that casts it to uuid unguarded then fails every query without a tenant with:
 * invalid input syntax for type uuid: "". The pool here has ONE connection, so reuse is certain.
 */
import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { DatabaseService } from './database.service';

const RT = process.env.REQ_PG_URL; const ADM = process.env.REQ_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;

type Sql = postgres.Sql | postgres.TransactionSql;
type Row = Record<string, string | number | Date>;

const tenant = () => ({
  company: randomUUID(), user: randomUUID(), project: randomUUID(), building: randomUUID(), level: randomUUID(),
  model: randomUUID(), element: randomUUID(), document: randomUUID(), notification: randomUUID(), node: randomUUID(),
  risk: randomUUID(), endpoint: randomUUID(),
});
type Tenant = ReturnType<typeof tenant>;

const later = new Date(Date.now() + 3_600_000);
const day = '2026-01-01';

/** Parents, in insert order; removed in reverse. */
const parents = (t: Tenant): [string, Row][] => [
  ['companies', { id: t.company, name: 'Guard', slug: `guard-${t.company}` }],
  ['users', { id: t.user, company_id: t.company, email: `${t.user}@m4os.test`, first_name: 'G', last_name: 'P', company_role: 'company_admin' }],
  ['projects', { id: t.project, company_id: t.company, name: 'P', created_by: t.user }],
  ['buildings', { id: t.building, company_id: t.company, project_id: t.project, name: 'B' }],
  ['levels', { id: t.level, company_id: t.company, building_id: t.building, name: 'L', level_order: 1 }],
  ['bim_models', { id: t.model, company_id: t.company, project_id: t.project, name: 'M', uploaded_by: t.user }],
  ['bim_elements', { id: t.element, company_id: t.company, project_id: t.project, model_id: t.model, ifc_guid: 'g', ifc_type: 'IfcWall' }],
  ['documents', { id: t.document, company_id: t.company, project_id: t.project, doc_type: 'other', title: 'D', uploaded_by: t.user }],
  ['notifications', { id: t.notification, company_id: t.company, user_id: t.user, type: 'x', title: 'N' }],
  ['risk_graph_nodes', { id: t.node, company_id: t.company, project_id: t.project, node_type: 'issue', entity_id: t.project, entity_table: 'issues', label: 'N' }],
  ['risks', {
    id: t.risk, company_id: t.company, project_id: t.project, root_node_id: t.node, title: 'R', category: 'c', automated_score: 1,
    automated_level: 'LOW', score: 1, level: 'LOW', probability: 1, impact: 1, exposure: 1, dependency: 1, urgency: 1, recurrence: 1,
    confidence_level: 'LOW',
  }],
];

/** One row in each table of migration 145 (webhook_endpoints before webhook_deliveries, which refers to it). */
const guarded = (t: Tenant): Record<string, Row> => {
  const c = { company_id: t.company }; const p = { ...c, project_id: t.project }; const u = { ...c, user_id: t.user };
  return {
    ai_usage_log: { ...u, user_role: 'company_admin', status: 'allowed' },
    bim_element_status_history: { ...p, element_id: t.element, to_status: 'x', performed_by: t.user },
    document_external_shares: { ...p, document_id: t.document, token: randomUUID(), expires_at: later, created_by: t.user },
    email_integrations: {
      ...u, provider: 'google', connected_email: 'a@m4os.test', scopes: 's', access_token_ciphertext: 'x', access_token_iv: 'x',
      access_token_auth_tag: 'x', refresh_token_ciphertext: 'x', refresh_token_iv: 'x', refresh_token_auth_tag: 'x', token_expires_at: later,
    },
    email_messages: {
      ...p, initiating_user_id: t.user, provider: 'google', sender_email: 'a@m4os.test', recipients_to: '[]', subject: 'S',
      status: 'sent', idempotency_key: randomUUID(),
    },
    gis_prep_jobs: { ...p, profile: 'p', source_filename: 'f', source_storage_key: 'k', settings: '{}', created_by: t.user },
    mail_accounts: { ...u, provider: 'imap', email: 'a@m4os.test', secret_ciphertext: 'x', secret_iv: 'x', secret_auth_tag: 'x' },
    notification_email_deliveries: { ...c, notification_id: t.notification, to_email: 'a@m4os.test' },
    notification_whatsapp_deliveries: { ...c, notification_id: t.notification, to_phone: '+0' },
    progress_report_shares: { ...p, date_from: day, date_to: day, token: randomUUID(), expires_at: later, created_by: t.user },
    project_join_requests: { ...p, user_id: t.user },
    project_organization_members: { ...p, slot: 'client', user_id: t.user, added_by: t.user },
    risk_assessment_history: { ...p, risk_id: t.risk, assessment_type: 'HUMAN' },
    site_drawing_import_batches: { ...p, original_filename: 'f.zip', storage_key: 'k', uploaded_by: t.user },
    today_deferrals: { ...u, item_key: 'k', source: 'task', item_id: 'i', local_date: day },
    today_reminders_sent: { ...u, item_key: 'k', local_date: day, local_time: '08:00' },
    user_ai_connections: { ...u, provider: 'openai', model: 'm', api_key_ciphertext: 'x', api_key_iv: 'x', api_key_auth_tag: 'x', api_key_last4: 'xxxx' },
    webhook_endpoints: { ...c, id: t.endpoint, url: 'https://m4os.test', secret: 's', event_types: '{}', created_by: t.user },
    webhook_deliveries: { ...c, webhook_endpoint_id: t.endpoint, event_type: 'x', payload: '{}' },
    workforce_agent_enrollment_codes: { ...u, code_hash: `${t.user}${t.user}`.replace(/-/g, ''), created_by: t.user, expires_at: later },
    zone_progress: { ...p, level_id: t.level, updated_by: t.user },
    zone_progress_history: { ...p, level_id: t.level, to_status: 'x', performed_by: t.user },
  };
};
const TABLES = Object.keys(guarded(tenant()));

/** The guarded comparison as PostgreSQL prints it. */
const SETTING = `current_setting('app.current_company_id'::text, true)`;
const GUARDED = ['company_id', 'id'].map((col) => `CASE WHEN (${SETTING} = ''::text) THEN false ELSE (${col} = (${SETTING})::uuid) END`);
/** True when the setting is still read somewhere outside the guarded comparison. */
const lacksGuard = (expr: string | null) =>
  GUARDED.reduce((e, g) => e.split(g).join(''), (expr ?? '').replace(/\s+/g, ' ')).includes('app.current_company_id');

d('tenant policies on a reused connection (real PostgreSQL)', () => {
  let rt: postgres.Sql; let adm: postgres.Sql; let db: DatabaseService;
  const a = tenant(); const b = tenant();

  /** Runs one ordinary tenant transaction, which leaves the company setting as '' on the only connection. */
  const reuseConnection = async () => {
    await db.withTenant(a.company, (sql) => sql`SELECT 1`);
    const [s] = await rt`SELECT current_setting('app.current_company_id', true) AS v`;
    expect(s.v).toBe('');
  };
  const companiesIn = (table: string) => (sql: Sql) =>
    sql<{ company_id: string }[]>`SELECT DISTINCT company_id FROM ${sql(table)} WHERE company_id IN ${sql([a.company, b.company])}`
      .then((r) => r.map((x) => x.company_id).sort());

  beforeAll(async () => {
    rt = postgres(RT!, { max: 1, onnotice: () => {} });
    adm = postgres(ADM!, { max: 1, onnotice: () => {} });
    db = new DatabaseService(rt);
    for (const t of [a, b]) {
      for (const [table, row] of [...parents(t), ...Object.entries(guarded(t))]) await adm`INSERT INTO ${adm(table)} ${adm(row)}`;
    }
  });

  afterAll(async () => {
    for (const t of [a, b]) {
      for (const table of [...TABLES].reverse()) await adm`DELETE FROM ${adm(table)} WHERE company_id = ${t.company}`;
      for (const [table, row] of parents(t).reverse()) await adm`DELETE FROM ${adm(table)} WHERE id = ${row.id}`;
    }
    await rt.end(); await adm.end();
  });

  it('runs as a role that row-level security applies to', async () => {
    const [r] = await rt`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  // Covers every table, present and future: a new policy that reads the company setting must use the CASE form.
  it('every policy that reads the company setting guards against an empty value', async () => {
    const policies = await adm<{ policy: string; qual: string | null; with_check: string | null }[]>`
      SELECT tablename || '.' || policyname AS policy, qual, with_check FROM pg_policies WHERE schemaname = 'public'`;
    const reads = policies.filter((p) => `${p.qual} ${p.with_check}`.includes('app.current_company_id'));
    expect(reads.length).toBeGreaterThan(100);
    expect(reads.filter((p) => lacksGuard(p.qual) || lacksGuard(p.with_check)).map((p) => p.policy).sort()).toEqual([]);
  });

  it('the check above recognises unguarded forms', () => {
    const plain = `(company_id = (${SETTING})::uuid)`;
    expect(lacksGuard(plain)).toBe(true);
    expect(lacksGuard(`((${SETTING} <> ''::text) AND ${plain})`)).toBe(true); // 052: AND does not stop the cast
    expect(lacksGuard(`(${GUARDED[0]} OR ${plain})`)).toBe(true);
    expect(lacksGuard(GUARDED[0].replace(/ (WHEN|ELSE|END)/g, '\n    $1'))).toBe(false);
    expect(lacksGuard(null)).toBe(false);
  });

  it.each(TABLES)('%s: no context sees nothing and does not fail, a tenant sees only its own rows', async (table) => {
    const [{ bypass }] = await adm<{ bypass: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = ${table} AND policyname = 'system_bypass') AS bypass`;
    expect(await companiesIn(table)(adm)).toEqual([a.company, b.company].sort()); // both rows exist
    await reuseConnection();
    expect(await companiesIn(table)(rt)).toEqual([]);
    expect(await db.withSystemBypass(companiesIn(table))).toEqual(bypass ? [a.company, b.company].sort() : []);
    expect(await db.withTenant(a.company, companiesIn(table))).toEqual([a.company]);
    expect(await db.withTenant(b.company, companiesIn(table))).toEqual([b.company]);
  });

  it.each(TABLES)('%s: a tenant can neither change, delete, insert nor hand over rows of another company', async (table) => {
    const count = (q: Promise<postgres.RowList<postgres.Row[]>>) => q.then((r) => r.count);
    expect(await db.withTenant(a.company, (s) => count(s`UPDATE ${s(table)} SET company_id = company_id WHERE company_id = ${b.company}`))).toBe(0);
    expect(await db.withTenant(a.company, (s) => count(s`DELETE FROM ${s(table)} WHERE company_id = ${b.company}`))).toBe(0);
    await expect(db.withTenant(a.company, (s) => s`UPDATE ${s(table)} SET company_id = ${b.company} WHERE company_id = ${a.company}`))
      .rejects.toThrow(/row-level security/);
    const insertForB = (s: Sql) => s`INSERT INTO ${s(table)} ${s({ ...guarded(b)[table] })}`;
    await expect(db.withTenant(a.company, insertForB)).rejects.toThrow(/row-level security/);
    await reuseConnection();
    await expect(insertForB(rt)).rejects.toThrow(/row-level security/);
  });
});
