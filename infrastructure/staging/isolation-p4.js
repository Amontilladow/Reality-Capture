'use strict';
/**
 * STAGING ONLY. Multi-company isolation for the BI reader logins (Phase 4): apply, verify, roll back.
 * Used by run-staging.js. No shell, no psql: every statement is sent through the postgres driver, and every identifier or
 * literal that depends on input is quoted by the SERVER (format() with %I / %L). Nothing here prints a password, a connection
 * string or a company id; only counts and PASS/FAIL lines.
 *
 *   assertSyntheticStaging(sql)   positive proof the target is the synthetic staging database (refuses otherwise)
 *   apply(sql, opts)              P01 (mapping and functions), P03 (five views), then P02 for each reader, in that order
 *   verify(opts)                  non-mutating isolation checks, as each reader and as the owner
 *   rollback(sql)                 Node port of P90_down.sql
 * The SQL files themselves are the reviewed ones in sql-p4/ (P01 and P03 contain no psql meta-commands).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pgmod = require('postgres');
const postgres = pgmod.default || pgmod;

const PILOT_SLUG = 'syn-m4-pilot';
const OTHER_SLUG = 'syn-other-co';
const READER_A = 'bi_reader';          // the existing login Superset uses: mapped to the pilot company
const READER_B = 'bi_reader_other';    // synthetic second-company login, used by the checks only
const VIEWS = ['drawing_register_status', 'open_rfis_issues', 'import_activity', 'projects', 'data_freshness'];

const ssl = () => (process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false);
function connect(user, password, startup) {
  return postgres({
    host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
    username: user, password, ssl: ssl(), max: 1, idle_timeout: 5, connect_timeout: 20, connection: startup || {}, onnotice: () => {},
  });
}
const owner = () => connect(process.env.DB_MIGRATOR_USER, process.env.DB_MIGRATOR_PASSWORD);

// Run every statement a server-side format() query returns (the equivalent of psql's \gexec).
async function gexec(tx, rows) { for (const r of rows) await tx.unsafe(Object.values(r)[0]); }

async function assertSyntheticStaging(sql) {
  const [d] = await sql`select current_database() db`;
  if (d.db !== process.env.STAGING_EXPECT_DB_NAME) throw new Error('connected database is not the expected staging database');
  await sql.begin(async (tx) => {
    await tx`select set_config('app.system_bypass', 'true', true)`;
    const [c] = await tx`select count(*)::int n, count(*) filter (where name like 'SYNTHETIC%')::int syn,
      count(*) filter (where slug in (${PILOT_SLUG}, ${OTHER_SLUG}))::int named from companies`;
    if (c.n === 0 || c.n !== c.syn || c.named !== 2) throw new Error(`target is not the synthetic staging data (companies=${c.n} synthetic=${c.syn} expected_slugs=${c.named})`);
    console.log(`  TARGET verified synthetic staging data: ${c.n} companies, all synthetic`);
  });
}

async function runFile(sql, name) {
  console.log(`  RUN   ${name}`);
  await sql.unsafe(fs.readFileSync(path.join(__dirname, 'sql-p4', name), 'utf8'));   // simple protocol: one implicit transaction
  console.log(`  OK    ${name}`);
}

// Node port of P02_register_reader.sql (same statements, same order, one transaction). The password is a bind parameter of format().
async function registerReader(sql, reader, slug, connLimit, password) {
  await sql.begin(async (tx) => {
    await tx`select set_config('app.system_bypass', 'true', true)`;
    const found = await tx`select id from companies where slug = ${slug}`;
    if (found.length !== 1) throw new Error('company slug not found or not unique');
    const companyId = found[0].id;
    await gexec(tx, await tx`select format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT %s', ${reader}::text, ${String(connLimit)}::text)
      where not exists (select 1 from pg_roles where rolname = ${reader})`);
    await gexec(tx, await tx`select format('ALTER ROLE %I LOGIN PASSWORD %L CONNECTION LIMIT %s', ${reader}::text, ${password}::text, ${String(connLimit)}::text)`);
    await gexec(tx, await tx`select format('ALTER ROLE %I SET statement_timeout = %L', ${reader}::text, '15s'::text)`);
    await gexec(tx, await tx`select format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', ${reader}::text, '30s'::text)`);
    await gexec(tx, await tx`select format('ALTER ROLE %I SET default_transaction_read_only = on', ${reader}::text)`);
    await gexec(tx, await tx`select format('ALTER ROLE %I SET search_path = bi', ${reader}::text)`);
    await gexec(tx, await tx`select format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), ${reader}::text)`);
    await gexec(tx, await tx`select format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), ${reader}::text)`);
    await tx.unsafe('SET LOCAL ROLE bi_owner');
    await gexec(tx, await tx`select format('GRANT USAGE ON SCHEMA bi TO %I', ${reader}::text)`);
    await gexec(tx, await tx`select format('GRANT EXECUTE ON FUNCTION bi.scope_company() TO %I', ${reader}::text)`);
    await gexec(tx, await tx`select format('GRANT SELECT ON bi.%I TO %I', v, ${reader}::text) from unnest(${VIEWS}::text[]) v where to_regclass('bi.' || v) is not null`);
    await tx`insert into bi.reader_company (role_name, company_id) values (${reader}, ${companyId})
      on conflict (role_name) do update set company_id = excluded.company_id where bi.reader_company.company_id = excluded.company_id`;
    const [m] = await tx`select (company_id = ${companyId}::uuid) as ok from bi.reader_company where role_name = ${reader}`;
    if (!m || !m.ok) throw new Error('this login is already mapped to a different company');
    await tx.unsafe('RESET ROLE');
  });
  console.log(`  OK    reader ${reader} registered for ${slug}`);
}

async function apply(sql, readerAPassword) {
  await runFile(sql, 'P01_mapping_and_functions.sql');
  await runFile(sql, 'P03_views.sql');
  await registerReader(sql, READER_A, PILOT_SLUG, 5, readerAPassword);
  // the second-company login exists only to prove isolation; its password is random, never stored or printed, and login is closed afterwards
  const pwB = crypto.randomBytes(24).toString('hex');
  await registerReader(sql, READER_B, OTHER_SLUG, 5, pwB);
  return pwB;
}

// Node port of P90_down.sql (does NOT recreate the Phase 3 views: the legacy staging SQL does that afterwards).
async function rollback(sql) {
  await sql.begin(async (tx) => {
    await tx.unsafe('SET LOCAL ROLE bi_owner');
    const [h] = await tx`select to_regclass('bi.reader_company') is not null as has`;
    const readers = h.has ? (await tx`select role_name::text r from bi.reader_company`).map((x) => x.r) : [];
    for (const r of readers) {
      await gexec(tx, await tx`select format('REVOKE ALL ON ALL TABLES IN SCHEMA bi FROM %I', ${r}::text)`);
      await gexec(tx, await tx`select format('REVOKE ALL ON FUNCTION bi.scope_company() FROM %I', ${r}::text) where to_regprocedure('bi.scope_company()') is not null`);
      await gexec(tx, await tx`select format('REVOKE ALL ON SCHEMA bi FROM %I', ${r}::text)`);
    }
    await tx.unsafe(`DROP VIEW IF EXISTS bi.drawing_register_status, bi.open_rfis_issues, bi.import_activity, bi.projects, bi.data_freshness;
      DROP FUNCTION IF EXISTS bi.scope_company(); DROP FUNCTION IF EXISTS bi.session_company(); DROP TABLE IF EXISTS bi.reader_company; RESET ROLE`);
    for (const r of readers) {
      await gexec(tx, await tx`select format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), ${r}::text)`);
      await gexec(tx, await tx`select format('DROP ROLE %I', ${r}::text)`);
    }
    console.log(`  OK    rollback: mapping, functions and views removed; ${readers.length} reader login(s) dropped`);
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Verification: non-mutating. Base data is never changed (the local matrix's poison-row tests are NOT run on staging).
async function verify(pwA, pwB) {
  const out = []; let failed = 0;
  const rec = (id, what, pass, detail) => { if (!pass) failed++; out.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'} | ${id} | ${what}${detail ? ' | ' + detail : ''}`); };
  const attempt = async (c, q) => { try { return { ok: true, rows: await c.unsafe(q) }; } catch (e) { return { ok: false, msg: String(e.message).slice(0, 80) }; } };
  const o = owner();
  const cid = {}; const exp = {};
  await o.begin(async (tx) => {
    await tx`select set_config('app.system_bypass', 'true', true)`;
    for (const [k, s] of [['A', PILOT_SLUG], ['B', OTHER_SLUG]]) {
      cid[k] = (await tx`select id from companies where slug = ${s}`)[0].id;
      const c = cid[k]; const n = async (q) => (await tx.unsafe(q, [c]))[0].n;
      exp[k] = {
        drawing_register_status: await n('select count(*)::int n from site_drawings where company_id = $1'),
        import_activity: await n('select count(*)::int n from site_drawing_import_batches where company_id = $1'),
        projects: await n('select count(*)::int n from projects where company_id = $1'),
        open_rfis_issues: (await n("select count(*)::int n from rfis where company_id = $1 and status in ('open','submitted','under_review','awaiting_clarification')")) + (await n("select count(*)::int n from issues where company_id = $1 and status not in ('resolved','closed','void')")),
        data_freshness: 1,
      };
    }
  });
  const logins = { A: [READER_A, pwA], B: [READER_B, pwB] };
  const rc = (k, ctx) => connect(logins[k][0], logins[k][1], ctx === 'own' ? { 'app.current_company_id': cid[k] } : ctx === 'other' ? { 'app.current_company_id': cid[k === 'A' ? 'B' : 'A'] } : {});
  const count = async (c, v) => (await c.unsafe(`select count(*)::int n from bi.${v}`))[0].n;
  // rows that carry data: data_freshness always returns one aggregate row, so it counts only if any value in it is not empty
  const rowsOf = async (c, v) => (v === 'data_freshness'
    ? (await c.unsafe('select count(*)::int n from bi.data_freshness where latest_drawing_change is not null or latest_rfi_change is not null or latest_issue_change is not null or latest_import_batch is not null'))[0].n
    : count(c, v));

  // I1 each reader sees exactly its own company's data in every view
  for (const k of ['A', 'B']) {
    const c = rc(k, 'own');
    for (const v of VIEWS) { const n = await count(c, v); rec(`I1${k}`, `${logins[k][0]} ${v} rows equal own-company base-table count`, n === exp[k][v], `rows=${n} expected=${exp[k][v]}`); }
    await c.end();
  }
  rec('I1', 'the two companies hold different data (isolation is not trivially true)', exp.A.drawing_register_status !== exp.B.drawing_register_status || exp.A.projects !== exp.B.projects);
  // I2 cross-company access is denied: no context, other company's context, switching after connect
  for (const k of ['A', 'B']) {
    for (const [label, ctx] of [['no company context', 'none'], ["the other company's context", 'other']]) {
      const c = rc(k, ctx); let total = 0; for (const v of VIEWS) total += await rowsOf(c, v); rec('I2', `${logins[k][0]} with ${label}: zero rows in the four data views, empty freshness`, total === 0, `rows=${total}`); await c.end();
    }
    const c = rc(k, 'own'); await c.unsafe(`select set_config('app.current_company_id', '${cid[k === 'A' ? 'B' : 'A']}', false)`);
    let t = 0; for (const v of VIEWS) t += await rowsOf(c, v); rec('I2', `${logins[k][0]} switching the setting to the other company after connecting: zero rows`, t === 0, `rows=${t}`);
    await c.unsafe(`select set_config('app.system_bypass','true',false), set_config('app.platform_owner','true',false), set_config('app.current_company_id','${cid[k]}',false)`);
    rec('I2', `${logins[k][0]} with bypass flags set: still exactly its own rows`, (await count(c, 'projects')) === exp[k].projects && (await count(c, 'drawing_register_status')) === exp[k].drawing_register_status);
    await attempt(c, `select set_config('app.current_company_id', 'not-a-uuid', false)`); const r = await attempt(c, 'select count(*) from bi.projects');
    rec('I2', `${logins[k][0]} malformed company context: error or zero rows`, !r.ok || Number(r.rows[0].count) === 0);
    await c.end();
  }
  // I3 direct SQL, privilege escalation, functions
  for (const k of ['A', 'B']) {
    const c = rc(k, 'own'); const L = logins[k][0];
    for (const [id, q] of [['base table', 'select count(*) from public.site_drawings'], ['users table', 'select count(*) from public.users'], ['companies table', 'select count(*) from public.companies'],
      ['mapping table', 'select * from bi.reader_company'], ['session_company()', 'select bi.session_company()'], ['pg_authid', 'select rolpassword from pg_authid'], ['pg_shadow', 'select passwd from pg_shadow'],
      ['SET ROLE bi_owner', 'set role bi_owner'], ['SET ROLE migrator', `set role "${process.env.DB_MIGRATOR_USER}"`], ['SET SESSION AUTHORIZATION other reader', `set session authorization ${logins[k === 'A' ? 'B' : 'A'][0]}`]]) {
      const r = await attempt(c, q); rec('I3', `${L}: ${id} refused`, !r.ok, r.ok ? 'ALLOWED' : r.msg);
    }
    const sc = await attempt(c, 'select bi.scope_company() as s'); rec('I3', `${L}: scope_company() returns only its own company`, sc.ok && String(sc.rows[0].s) === String(cid[k]));
    const sc2 = rc(k, 'other'); const x = await attempt(sc2, 'select bi.scope_company() as s'); rec('I3', `${L}: scope_company() with the other company's context returns nothing`, x.ok && x.rows[0].s === null); await sc2.end();
    await c.end();
    // writes refused, also after switching read-only off
    const w = rc(k, 'own'); await attempt(w, 'set default_transaction_read_only = off'); await attempt(w, 'set session characteristics as transaction read write');
    for (const q of ['insert into public.projects(id) values (gen_random_uuid())', 'update public.projects set name = \'x\'', 'delete from public.rfis', 'truncate public.rfis', 'create table public.p4_probe(x int)', 'create temp table p4_probe(x int)', 'create table bi.p4_probe(x int)', 'drop view bi.projects', 'create function public.p4_probe() returns int language sql as \'select 1\'', 'update bi.projects set project_name = \'x\'']) {
      const r = await attempt(w, q); rec('I3', `${L}: write/DDL refused (${q.slice(0, 32)}...)`, !r.ok, r.ok ? 'ALLOWED' : r.msg);
    }
    await w.end();
  }
  // I4 connection reuse: a pool of one connection per login, interleaved 60 times, plus a connection that was manipulated and is then reused/closed
  const pa = rc('A', 'own'), pb = rc('B', 'own'); let mix = 0;
  for (let i = 0; i < 30; i++) { if ((await count(pa, 'projects')) !== exp.A.projects) mix++; if ((await count(pb, 'projects')) !== exp.B.projects) mix++; }
  rec('I4', 'alternating reader connections 60 times: every answer belongs to the right company', mix === 0, `mixups=${mix}`);
  await pa.unsafe(`select set_config('app.current_company_id', '${cid.B}', false)`); const after = await count(pa, 'projects'); await pa.end();
  const pa2 = rc('A', 'own'); const fresh = await count(pa2, 'projects'); await pa2.end(); await pb.end();
  rec('I4', 'a connection manipulated to the other company sees nothing; a new connection starts clean', after === 0 && fresh === exp.A.projects, `manipulated=${after} fresh=${fresh}`);
  const burst = rc('A', 'own'); const par = await Promise.all(Array.from({ length: 12 }, () => count(burst, 'drawing_register_status'))); await burst.end();
  rec('I4', 'twelve concurrent queries on one connection all return own rows', par.every((n) => n === exp.A.drawing_register_status));
  // I5 role and mapping integrity
  const att = await o`select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolconnlimit, rolcanlogin from pg_roles where rolname in (${READER_A}, ${READER_B}) order by 1`;
  rec('I5', 'both reader roles: no superuser, bypassrls, createrole, createdb or replication; connection limit 5', att.length === 2 && att.every((r) => !r.rolsuper && !r.rolbypassrls && !r.rolcreaterole && !r.rolcreatedb && !r.rolreplication && r.rolconnlimit === 5));
  const map = await o.begin(async (tx) => { await tx.unsafe('SET LOCAL ROLE bi_owner'); return tx`select role_name::text r, company_id::text c from bi.reader_company order by 1`; });
  rec('I5', 'mapping holds exactly the two logins, each to a different company', map.length === 2 && map[0].c !== map[1].c && map.find((m) => m.r === READER_A).c === String(cid.A) && map.find((m) => m.r === READER_B).c === String(cid.B));
  const own = await o`select pg_get_userbyid(p.proowner) as o, p.prosecdef as def, array_to_string(p.proconfig, ',') as cfg from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bi' and p.proname in ('session_company', 'scope_company') order by p.proname`;
  rec('I5', 'both functions are owned by bi_owner, security definer, fixed search_path', own.length === 2 && own.every((f) => f.o === 'bi_owner' && f.def && /search_path/.test(f.cfg || '')));
  const pub = await o.begin(async (tx) => { await tx.unsafe('SET LOCAL ROLE bi_owner'); return tx`select has_function_privilege('public', 'bi.session_company()', 'execute') a, has_function_privilege('public', 'bi.scope_company()', 'execute') b, has_function_privilege(${READER_A}, 'bi.session_company()', 'execute') c`; });
  rec('I5', 'PUBLIC and the reader cannot execute session_company(); PUBLIC cannot execute scope_company()', !pub[0].a && !pub[0].b && !pub[0].c);
  await o.end();
  console.log(`\nISOLATION CHECKS: ${out.length - failed} of ${out.length} passed`);
  return { failed, total: out.length };
}

module.exports = { assertSyntheticStaging, apply, verify, rollback, owner, connect, READER_A, READER_B };
