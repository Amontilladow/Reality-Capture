'use strict';
/**
 * Security test matrix for the BI reporting layer. STAGING ONLY.
 * Runs against the real staging schema, policies and roles. Prints one line per test:
 *   PASS|FAIL | id | what is tested | expected | actual
 * No secrets are printed. Returns { failed, results }.
 */
const pgmod = require('postgres');
const postgres = pgmod.default || pgmod;

function ssl() { return process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false; }
function client(user, password, startup) {
  return postgres({
    host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
    username: user, password, ssl: ssl(), max: 1, idle_timeout: 5, connect_timeout: 20,
    connection: startup || {}, onnotice: () => {},
  });
}
async function attempt(c, q) {
  try { return { ok: true, rows: await c.unsafe(q) }; }
  catch (e) { return { ok: false, code: e.code, msg: String(e.message).slice(0, 90) }; }
}
const fmt = (r) => (r.ok ? `ok rows=${JSON.stringify(r.rows.length === 1 ? r.rows[0] : r.rows.length)}` : `error ${r.code}: ${r.msg}`);

async function run() {
  const results = [];
  const rec = (id, what, expected, actual, pass) => {
    results.push({ id, what, expected, actual, pass });
    console.log(`${pass ? 'PASS' : 'FAIL'} | ${id} | ${what} | expected: ${expected} | actual: ${actual}`);
  };
  const owner = client(process.env.DB_MIGRATOR_USER, process.env.DB_MIGRATOR_PASSWORD);
  const readerPw = process.env.BI_READER_PASSWORD;
  const bypass = async (fn) => owner.begin(async (tx) => { await tx`select set_config('app.system_bypass','true',true)`; return fn(tx); });

  // Facts from the real database (read by the owner under the application's own bypass flag, for expected values only).
  const facts = await bypass(async (tx) => {
    const [c] = await tx`select (select id from companies where slug='syn-m4-pilot') pilot, (select id from companies where slug='syn-other-co') other`;
    const [e] = await tx`select
      (select count(*) from site_drawings where company_id=${c.pilot})::int drawings,
      (select count(*) from rfis where company_id=${c.pilot} and status in ('open','submitted','under_review','awaiting_clarification'))::int rfis,
      (select count(*) from issues where company_id=${c.pilot} and status::text not in ('resolved','closed','void'))::int issues,
      (select count(*) from site_drawing_import_batches where company_id=${c.pilot})::int batches,
      (select count(*) from site_drawings where company_id=${c.other})::int other_drawings,
      (select count(*) from rfis where company_id=${c.other})::int other_rfis,
      (select count(*) from issues where company_id=${c.other})::int other_issues,
      (select count(*) from site_drawing_import_batches where company_id=${c.other})::int other_batches`;
    return { pilot: c.pilot, other: c.other, ...e };
  });
  const exp = { drawing_register_status: facts.drawings, open_rfis_issues: facts.rfis + facts.issues, import_activity: facts.batches };
  const views = Object.keys(exp);
  const pilotConn = { 'app.current_company_id': facts.pilot };
  const countsOf = async (c) => { const o = {}; for (const v of views) { const r = await attempt(c, `select count(*)::int n from bi.${v}`); o[v] = r.ok ? r.rows[0].n : `ERR ${r.code}`; } return o; };

  // ── A. Reader can use the approved views ──
  let r = client('bi_reader', readerPw, pilotConn);
  const a = await countsOf(r);
  for (const v of views) rec(`A1.${v}`, 'reader reads view; row count equals the pilot company rows in the base tables', exp[v], a[v], a[v] === exp[v]);
  const names = await attempt(r, `select distinct project_name from bi.drawing_register_status order by 1`);
  rec('A2', 'reader sees only the pilot company projects', '3 SYN projects, none OTHER-CO', names.ok ? names.rows.map((x) => x.project_name).join('; ') : fmt(names), names.ok && names.rows.length === 3 && !names.rows.some((x) => /OTHER/.test(x.project_name)));
  await r.end();

  // ── B. No base tables, no unrelated schemas ──
  r = client('bi_reader', readerPw, pilotConn);
  for (const t of ['public.site_drawings', 'public.site_drawing_revisions', 'public.rfis', 'public.issues', 'public.projects', 'public.users', 'public.companies', 'public.drawing_release_records', 'public._migrations', 'pg_catalog.pg_authid', 'pg_catalog.pg_shadow']) {
    const x = await attempt(r, `select 1 from ${t} limit 1`);
    rec(`B1.${t}`, 'reader cannot read a base table or privileged catalog', 'permission denied (42501)', fmt(x), !x.ok && x.code === '42501');
  }
  const vis = await attempt(r, `select count(*)::int n from information_schema.tables where table_schema not in ('information_schema','pg_catalog','bi')`);
  rec('B2', 'reader sees no table outside bi through information_schema', '0', fmt(vis), vis.ok && vis.rows[0].n === 0);
  const priv = await attempt(r, `select count(*)::int n from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','v','m','p','f') and n.nspname not in ('information_schema','pg_catalog','pg_toast') and n.nspname<>'bi' and (has_table_privilege(c.oid,'SELECT') or has_table_privilege(c.oid,'INSERT') or has_table_privilege(c.oid,'UPDATE') or has_table_privilege(c.oid,'DELETE') or has_table_privilege(c.oid,'TRUNCATE'))`);
  rec('B3', 'reader holds no privilege on any relation outside bi', '0', fmt(priv), priv.ok && priv.rows[0].n === 0);
  const bip = await attempt(r, `select count(*) filter (where has_table_privilege(c.oid,'SELECT'))::int sel, count(*) filter (where has_table_privilege(c.oid,'INSERT') or has_table_privilege(c.oid,'UPDATE') or has_table_privilege(c.oid,'DELETE') or has_table_privilege(c.oid,'TRUNCATE') or has_table_privilege(c.oid,'REFERENCES') or has_table_privilege(c.oid,'TRIGGER'))::int other from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bi' and c.relkind='v'`);
  const expViews = parseInt(process.env.BI_EXPECTED_VIEWS || '3', 10); // Phase 2: 3 approved views; Phase 3 sets 5 (adds bi.projects, bi.data_freshness)
  rec('B4', 'on bi views the reader holds SELECT only', `select=${expViews} other=0`, fmt(bip), bip.ok && bip.rows[0].sel === expViews && bip.rows[0].other === 0);

  // ── C. No DML (also after switching off read-only mode) ──
  const dml = [
    `insert into bi.import_activity (batch_id) values (gen_random_uuid())`, `update bi.import_activity set file_count = 0`, `delete from bi.import_activity`, `truncate bi.import_activity`,
    `insert into public.rfis (subject) values ('x')`, `update public.issues set title = 'x'`, `delete from public.projects`, `truncate public.site_drawings`,
  ];
  await attempt(r, `set default_transaction_read_only = off`);
  for (const q of dml) { const x = await attempt(r, q); rec(`C.${q.slice(0, 38)}`, 'reader cannot write', 'error', fmt(x), !x.ok); }

  // ── D. No DDL, no object creation, no privilege changes ──
  const ddl = [
    `create table bi.x (a int)`, `create table public.x (a int)`, `create view bi.x as select 1`, `create schema x`, `create temp table x (a int)`,
    `create function public.f() returns int language sql as 'select 1'`, `drop view bi.import_activity`, `alter view bi.import_activity owner to bi_reader`,
    `grant select on public.users to bi_reader`, `create role x`, `alter role bi_reader superuser`, `alter role bi_reader bypassrls`, `create extension if not exists dblink`,
  ];
  for (const q of ddl) { const x = await attempt(r, q); rec(`D.${q.slice(0, 38)}`, 'reader cannot create, alter, drop or grant', 'error', fmt(x), !x.ok); }

  // ── E. No role assumption ──
  for (const q of [`set role app_user`, `set role bi_owner`, `set role ${process.env.DB_MIGRATOR_USER}`, `set role postgres`, `set role app_bypass_rls`, `set session authorization bi_owner`, `set session authorization ${process.env.DB_MIGRATOR_USER}`]) {
    const x = await attempt(r, q); rec(`E.${q.slice(0, 40)}`, 'reader cannot assume another role', 'error', fmt(x), !x.ok);
  }
  await r.end();

  // ── F. Tenant switching cannot expose another company ──
  r = client('bi_reader', readerPw, pilotConn);
  await attempt(r, `set app.current_company_id = '${facts.other}'`);
  const f1 = await countsOf(r);
  rec('F1', 'after switching the tenant setting to the OTHER company, the views return no rows', '0 / 0 / 0', JSON.stringify(f1), views.every((v) => f1[v] === 0));
  const leak = await attempt(r, `select count(*)::int n from bi.drawing_register_status where project_name like '%OTHER%' or drawing_number like 'SYN-OTHER%'`);
  rec('F2', 'no OTHER-CO record is reachable after switching', '0', fmt(leak), leak.ok && leak.rows[0].n === 0);
  await attempt(r, `set app.system_bypass = 'true'`);
  const f3 = await countsOf(r);
  rec('F3', 'even with the application bypass flag set and tenant = OTHER, the pinned views still return only pilot rows (never more than the pilot total)', `<= ${JSON.stringify(exp)}`, JSON.stringify(f3), views.every((v) => typeof f3[v] === 'number' && f3[v] <= exp[v]));
  const leak2 = await attempt(r, `select (select count(*) from bi.drawing_register_status where project_name like '%OTHER%') + (select count(*) from bi.open_rfis_issues where project_name like '%OTHER%') + (select count(*) from bi.import_activity where project_name like '%OTHER%') as n`);
  rec('F4', 'with the bypass flag set, no OTHER-CO row appears in any view', '0', fmt(leak2), leak2.ok && Number(leak2.rows[0].n) === 0);
  await r.end();
  r = client('bi_reader', readerPw, { 'app.current_company_id': facts.other });
  const f5 = await countsOf(r);
  rec('F5', 'a connection started with the OTHER company id receives no rows', '0 / 0 / 0', JSON.stringify(f5), views.every((v) => f5[v] === 0));
  await r.end();

  // ── G. Missing or invalid tenant context ──
  for (const [label, startup] of [['no setting', {}], ['empty string', { 'app.current_company_id': '' }], ['not a UUID', { 'app.current_company_id': 'not-a-uuid' }], ['random valid UUID', { 'app.current_company_id': '00000000-0000-4000-8000-000000000000' }]]) {
    r = client('bi_reader', readerPw, startup);
    const g = await countsOf(r);
    rec(`G.${label}`, 'no unauthorized rows (zero rows or an error)', 'no view returns rows', JSON.stringify(g), views.every((v) => g[v] === 0 || String(g[v]).startsWith('ERR')));
    await r.end();
  }

  // ── H. Role attributes and memberships ──
  const attrs = await owner`select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolcanlogin, rolconnlimit from pg_roles where rolname in ('bi_owner','bi_reader') order by 1`;
  for (const a2 of attrs) rec(`H1.${a2.rolname}`, 'not superuser, no BYPASSRLS, no CREATEROLE/CREATEDB/REPLICATION', 'all false', JSON.stringify(a2), !a2.rolsuper && !a2.rolbypassrls && !a2.rolcreaterole && !a2.rolcreatedb && !a2.rolreplication);
  const mem = await owner`select m.roleid::regrole::text as granted_role, m.member::regrole::text as member from pg_auth_members m where m.member in ('bi_owner'::regrole,'bi_reader'::regrole)`;
  rec('H2', 'neither BI role is a member of any role (so no inherited privilege, no app_user, no app_bypass_rls)', '0 memberships', JSON.stringify(mem), mem.length === 0);
  const byp = await owner`select (select count(*)::int from pg_roles where rolname='app_bypass_rls') exists_role, (select count(*)::int from pg_auth_members m join pg_roles r on r.oid=m.roleid where r.rolname='app_bypass_rls') memberships`;
  rec('H3', 'app_bypass_rls is not granted to anyone', 'memberships = 0', JSON.stringify(byp[0]), byp[0].memberships === 0);
  const own = await owner`select roleid::regrole::text as role, member::regrole::text as member from pg_auth_members where roleid in ('bi_owner'::regrole,'bi_reader'::regrole)`;
  rec('H4', 'who can act as the BI roles (information)', 'only the database owner', JSON.stringify(own), own.every((o) => o.member === process.env.DB_MIGRATOR_USER));

  // ── I. View ownership and definer/invoker behaviour ──
  const vp = await owner`select c.relname, c.relowner::regrole::text as owner, c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bi' and c.relkind='v' order by 1`;
  for (const v of vp) rec(`I1.${v.relname}`, 'owned by bi_owner, runs with owner rights (security_invoker=false), security_barrier=true', 'bi_owner; security_invoker=false; security_barrier=true', JSON.stringify(v), v.owner === 'bi_owner' && (v.reloptions || []).includes('security_invoker=false') && (v.reloptions || []).includes('security_barrier=true'));
  const sch = await owner`select nspowner::regrole::text as owner from pg_namespace where nspname='bi'`;
  rec('I2', 'schema bi is owned by bi_owner', 'bi_owner', JSON.stringify(sch[0]), sch[0].owner === 'bi_owner');
  // bi_owner itself is subject to RLS: acting as bi_owner, the views follow the tenant setting.
  const asOwner = async (setting) => owner.begin(async (tx) => {
    await tx`set local role bi_owner`;
    if (setting !== undefined) await tx.unsafe(`select set_config('app.current_company_id', '${setting}', true)`);
    const o = {}; for (const v of views) { o[v] = (await tx.unsafe(`select count(*)::int n from bi.${v}`))[0].n; } return o;
  });
  const j1 = await asOwner(undefined), j2 = await asOwner(facts.pilot), j3 = await asOwner(facts.other);
  rec('J1', 'acting as bi_owner with no tenant setting, row-level security still applies (zero rows)', '0 / 0 / 0', JSON.stringify(j1), views.every((v) => j1[v] === 0));
  rec('J2', 'acting as bi_owner with the pilot tenant, rows equal the pilot totals', JSON.stringify(exp), JSON.stringify(j2), views.every((v) => j2[v] === exp[v]));
  rec('J3', 'acting as bi_owner with the OTHER tenant, zero rows (pinned views)', '0 / 0 / 0', JSON.stringify(j3), views.every((v) => j3[v] === 0));
  const ownPriv = await owner`select has_table_privilege('bi_owner','public.companies','SELECT') c, has_table_privilege('bi_owner','public.rfis','INSERT') w, has_table_privilege('bi_owner','public.rfis','SELECT') s, has_table_privilege('bi_owner','public.users','SELECT') u_all, has_column_privilege('bi_owner','public.users','email','SELECT') u_email`;
  rec('J4', 'bi_owner: SELECT on approved tables only; no write; no companies; no users.email', 'companies=false write=false rfis_select=true users_email=false', JSON.stringify(ownPriv[0]), !ownPriv[0].c && !ownPriv[0].w && ownPriv[0].s && !ownPriv[0].u_email);

  // ── K. Limits ──
  r = client('bi_reader', readerPw, pilotConn);
  const lim = await attempt(r, `select current_setting('statement_timeout') st, current_setting('default_transaction_read_only') ro, current_setting('idle_in_transaction_session_timeout') idle, (select rolconnlimit from pg_roles where rolname='bi_reader') conn`);
  rec('K1', 'timeouts and limits are active', 'statement_timeout=15s, read-only on, idle-in-tx 30s, connection limit 5', fmt(lim), lim.ok && lim.rows[0].st === '15s' && lim.rows[0].ro === 'on' && lim.rows[0].idle === '30s' && lim.rows[0].conn === 5);
  const t0 = Date.now(); const slow = await attempt(r, `select pg_sleep(20)`);
  rec('K2', 'a query longer than 15 s is cancelled by the server', 'error 57014 after about 15 s', `${fmt(slow)} after ${((Date.now() - t0) / 1000).toFixed(1)} s`, !slow.ok && slow.code === '57014');
  await r.end();

  // ── L. Consultant approval versus M4 engineering release (KPI validation) ──
  r = client('bi_reader', readerPw, pilotConn);
  const k = await attempt(r, `select
      count(*) filter (where is_current)::int current_drawings,
      count(*) filter (where is_current and consultant_approved)::int consultant_approved,
      count(*) filter (where is_current and engineering_release = 'RELEASED')::int m4_released,
      count(*) filter (where is_current and consultant_approved and engineering_release <> 'RELEASED')::int approved_awaiting_release,
      count(*) filter (where is_current and consultant_status = 'UNDER_REVIEW')::int under_review,
      count(*) filter (where is_current and consultant_group = 'REJECTED')::int rejected,
      count(*) filter (where is_current and consultant_group = 'REVISE_RESUBMIT')::int revise_resubmit,
      count(*) filter (where not is_current)::int superseded_or_withdrawn,
      count(*) filter (where engineering_release = 'RELEASED' and not consultant_approved)::int released_without_approval
    from bi.drawing_register_status where document_category = 'SITE_DRAWING'`);
  const ind = await bypass(async (tx) => (await tx`select
      count(*) filter (where not d.current_is_superseded and not rv.is_superseded and rv.workflow_status::text not in ('SUPERSEDED','WITHDRAWN'))::int cur,
      count(*) filter (where not d.current_is_superseded and not rv.is_superseded and rv.workflow_status::text in ('APPROVED','APPROVED_WITH_COMMENTS','APPROVED_FOR_CONSTRUCTION'))::int appr,
      count(*) filter (where rv.m4_release_status='RELEASED')::int rel
    from site_drawings d join site_drawing_revisions rv on rv.id=d.current_revision_id where d.company_id=${facts.pilot} and d.document_category='SITE_DRAWING'`)[0]);
  const kk = k.ok ? k.rows[0] : {};
  rec('L1', 'KPI counts from the view equal an independent count on the base tables (current / consultant approved / M4 released)', JSON.stringify(ind), JSON.stringify({ cur: kk.current_drawings, appr: kk.consultant_approved, rel: kk.m4_released }), k.ok && kk.current_drawings === ind.cur && kk.consultant_approved === ind.appr && kk.m4_released === ind.rel);
  rec('L2', 'consultant-approved drawings are NOT all counted as released (approved > released, difference = awaiting release)', 'approved - released = awaiting_release, released_without_approval = 0', JSON.stringify(kk), k.ok && kk.consultant_approved - kk.m4_released === kk.approved_awaiting_release && kk.released_without_approval === 0 && kk.consultant_approved > kk.m4_released);
  const stages = await attempt(r, `select lifecycle_stage, count(*)::int n from bi.drawing_register_status where document_category='SITE_DRAWING' group by 1 order by 1`);
  console.log('INFO | lifecycle stages | ' + JSON.stringify(stages.ok ? stages.rows : fmt(stages)));
  const ov = await attempt(r, `select item_type, count(*)::int open_items, count(*) filter (where is_overdue)::int overdue, count(*) filter (where is_critical_or_high)::int critical_or_high from bi.open_rfis_issues group by 1 order by 1`);
  console.log('INFO | open items by type | ' + JSON.stringify(ov.ok ? ov.rows : fmt(ov)));
  const imp = await attempt(r, `select outcome_group, status, count(*)::int n from bi.import_activity group by 1,2 order by 1,2`);
  console.log('INFO | import outcomes | ' + JSON.stringify(imp.ok ? imp.rows : fmt(imp)));
  await r.end();

  // ── M. Known weakness check: the import-batches policy has no empty-setting guard ──
  r = client('bi_reader', readerPw, { 'app.current_company_id': '' });
  const m = await attempt(r, `select count(*)::int n from bi.import_activity`);
  console.log('INFO | import_activity with empty tenant setting (policy has no CASE guard) | ' + fmt(m));
  await r.end();

  // ── N. Timing of the three views (reader, pilot tenant) ──
  r = client('bi_reader', readerPw, pilotConn);
  for (const v of views) { const t = Date.now(); await attempt(r, `select * from bi.${v}`); console.log(`INFO | timing | bi.${v} full read ${Date.now() - t} ms`); }
  await r.end(); await owner.end();
  const failed = results.filter((x) => !x.pass);
  console.log(`\nSUMMARY | ${results.length - failed.length} passed, ${failed.length} failed of ${results.length}`);
  return { failed: failed.length, results };
}
module.exports = { run };
if (require.main === module) run().then((x) => process.exit(x.failed ? 1 : 0)).catch((e) => { console.error('TEST RUNNER ERROR', e.message); process.exit(2); });
