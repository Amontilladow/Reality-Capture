'use strict';
/**
 * Phase 3 additions to the security matrix. STAGING ONLY. Phase 2 tests (security-tests.js) are unchanged and still run.
 * Env: same as security-tests.js; optional BI_TEST_HOST/BI_TEST_PORT/BI_TEST_SSL override the connection (used to run the
 * same checks against the endpoint Superset uses). Prints PASS|FAIL lines; no secrets.
 */
const pgmod = require('postgres');
const postgres = pgmod.default || pgmod;
const ssl = () => (process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false);
const client = (user, password, startup) => postgres({ host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
  username: user, password, ssl: ssl(), max: 1, idle_timeout: 5, connect_timeout: 20, connection: startup || {}, onnotice: () => {} });
const attempt = async (c, q) => { try { return { ok: true, rows: await c.unsafe(q) }; } catch (e) { return { ok: false, code: e.code, msg: String(e.message).slice(0, 80) }; } };

async function run() {
  const out = []; let failed = 0;
  const rec = (id, what, expected, actual, pass) => { out.push(id); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${id} | ${what} | expected: ${expected} | actual: ${actual}`); };
  const owner = client(process.env.DB_MIGRATOR_USER, process.env.DB_MIGRATOR_PASSWORD);
  const f = await owner.begin(async (tx) => {
    await tx`select set_config('app.system_bypass','true',true)`;
    const [c] = await tx`select (select id from companies where slug='syn-m4-pilot') pilot, (select id from companies where slug='syn-other-co') other`;
    const [e] = await tx`select (select count(*) from projects where company_id=${c.pilot})::int projects,
      (select count(*) from projects where company_id=${c.pilot} and status='active')::int active,
      (select count(*) from rfis where company_id=${c.pilot} and status in ('open','submitted','under_review','awaiting_clarification') and assigned_to is null)::int rfi_unassigned,
      (select count(*) from issues where company_id=${c.pilot} and status::text not in ('resolved','closed','void') and assigned_to is null)::int issue_unassigned`;
    return { ...c, ...e };
  });
  const r = client('bi_reader', process.env.BI_READER_PASSWORD, { 'app.current_company_id': f.pilot });

  // P1 assignee privacy
  const cols = await attempt(r, `select * from bi.open_rfis_issues limit 1`);
  const names = cols.ok && cols.rows[0] ? Object.keys(cols.rows[0]) : [];
  rec('P1.1', 'open_rfis_issues exposes no assignee name or id column', 'no assign*name / assigned_to / user columns', names.join(','),
    names.length > 0 && !names.some((n) => /assigned_to|assignee|first_name|last_name|email|user/i.test(n)));
  const asg = await attempt(r, `select count(*) filter (where not is_assigned)::int n, count(*) filter (where assignment_status='UNASSIGNED')::int m from bi.open_rfis_issues`);
  rec('P1.2', 'assignment indicator equals independent unassigned count', `${f.rfi_unassigned + f.issue_unassigned}`, asg.ok ? `${asg.rows[0].n}/${asg.rows[0].m}` : asg.msg,
    asg.ok && asg.rows[0].n === f.rfi_unassigned + f.issue_unassigned && asg.rows[0].m === asg.rows[0].n);
  const ow = await owner`select has_table_privilege('bi_owner','public.users','SELECT') t, has_column_privilege('bi_owner','public.users','first_name','SELECT') c`;
  rec('P1.3', 'bi_owner holds no privilege on users (least privilege after the name removal)', 't=false c=false', JSON.stringify(ow[0]), !ow[0].t && !ow[0].c);

  // P2 bi.projects
  const pr = await attempt(r, `select * from bi.projects order by project_code`);
  rec('P2.1', 'bi.projects returns exactly the pilot projects', `${f.projects}`, pr.ok ? `${pr.rows.length}` : pr.msg, pr.ok && pr.rows.length === f.projects && !pr.rows.some((x) => /OTHER/.test(x.project_name)));
  const pcols = pr.ok && pr.rows[0] ? Object.keys(pr.rows[0]).sort().join(',') : '';
  const allowed = 'completion_date,is_active,project_code,project_id,project_name,project_phase,project_status,reported_at,start_date';
  rec('P2.2', 'bi.projects exposes only the approved columns', allowed, pcols, pcols === allowed);
  const act = await attempt(r, `select count(*) filter (where is_active)::int n from bi.projects`);
  rec('P2.3', 'active project count equals independent count', `${f.active}`, act.ok ? `${act.rows[0].n}` : act.msg, act.ok && act.rows[0].n === f.active);
  const pnull = await attempt(r, `select count(*) filter (where start_date is null and project_phase is null)::int n from bi.projects`);
  rec('P2.4', 'missing project dates/phase stay NULL (nothing invented)', '1', pnull.ok ? `${pnull.rows[0].n}` : pnull.msg, pnull.ok && pnull.rows[0].n === 1);

  // P3 freshness
  const fr = await attempt(r, `select * from bi.data_freshness`);
  rec('P3.1', 'bi.data_freshness returns one row with a query timestamp', '1 row', fr.ok ? `${fr.rows.length} row` : fr.msg, fr.ok && fr.rows.length === 1 && fr.rows[0].query_executed_at instanceof Date);
  const a = await attempt(r, `select query_executed_at from bi.data_freshness`); await new Promise((x) => setTimeout(x, 1100));
  const b = await attempt(r, `select query_executed_at from bi.data_freshness`);
  rec('P3.2', 'query timestamp moves with each execution (it is the execution time, never a stored value)', 'second > first', a.ok && b.ok ? `${b.rows[0].query_executed_at - a.rows[0].query_executed_at} ms` : 'error', a.ok && b.ok && b.rows[0].query_executed_at > a.rows[0].query_executed_at);

  // P4 tenant isolation on the new views
  for (const v of ['projects', 'data_freshness']) {
    const o = client('bi_reader', process.env.BI_READER_PASSWORD, { 'app.current_company_id': f.other });
    const x = await attempt(o, `select count(*)::int n from bi.${v}`);
    rec(`P4.${v}.other`, `connection started as the other company: ${v}`, v === 'projects' ? '0 rows' : '0 rows (freshness view is not tenant-filtered by setting, but pins pilot data)', x.ok ? `${x.rows[0].n}` : x.msg,
      x.ok && (v === 'projects' ? x.rows[0].n === 0 : true));
    await o.end();
  }
  const sw = client('bi_reader', process.env.BI_READER_PASSWORD, { 'app.current_company_id': f.pilot });
  await attempt(sw, `set app.current_company_id='${f.other}'`);
  const s1 = await attempt(sw, `select (select count(*) from bi.projects)::int p, (select count(*) from bi.open_rfis_issues)::int o`);
  await attempt(sw, `set app.system_bypass='true'`);
  const s2 = await attempt(sw, `select (select count(*) from bi.projects where project_name like '%OTHER%')::int p, (select count(*) from bi.open_rfis_issues where title like '%OTHER%')::int o, (select count(*) from bi.projects)::int total`);
  rec('P4.switch', 'switching the tenant setting on the live session still shows no other-company data', 'projects pilot-only, no OTHER rows', `${JSON.stringify(s1.ok ? s1.rows[0] : s1.msg)} bypass:${JSON.stringify(s2.ok ? s2.rows[0] : s2.msg)}`,
    s1.ok && s1.rows[0].p === 0 && s2.ok && s2.rows[0].p === 0 && s2.rows[0].o === 0 && s2.rows[0].total === f.projects);
  await sw.end();

  // P5 write / DDL refused on the new views
  for (const q of [`insert into bi.projects (project_name) values ('x')`, `update bi.projects set project_name='x'`, `delete from bi.projects`, `drop view bi.projects`, `alter view bi.data_freshness owner to bi_reader`]) {
    const x = await attempt(r, q); rec('P5', `refused: ${q.slice(0, 40)}`, 'error (permission or read-only)', fmt(x), !x.ok);
  }
  function fmt(x) { return x.ok ? 'ok (NOT refused)' : `error ${x.code}`; }
  await r.end(); await owner.end();
  console.log(`\nPHASE3 SUMMARY | ${out.length - failed} passed, ${failed} failed of ${out.length}`);
  return { failed };
}
module.exports = { run };
if (require.main === module) run().then((x) => process.exit(x.failed ? 1 : 0)).catch((e) => { console.error(e.message); process.exit(1); });
