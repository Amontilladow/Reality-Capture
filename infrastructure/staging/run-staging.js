'use strict';
// Phase 3: the shared secret arrives from the Render environment group under this name; it takes precedence.
if (process.env.M4OS_BI_READER_PASSWORD) process.env.BI_READER_PASSWORD = process.env.M4OS_BI_READER_PASSWORD;
/**
 * STAGING ONLY. One manual run does, in order, and stops at the first failure:
 *   0. refuses to run unless the target database is exactly the expected staging database;
 *   1. applies the repository's SQL migrations (the existing runner: approved ceiling, migrations 127/128 held);
 *   2. runs infrastructure/staging/sql/*.sql in order (synthetic data, BI roles and views);
 *   3. sets bi_reader's password from a secret Render generated (never printed);
 *   4. runs the security test matrix as bi_reader.
 * Every step is safe to repeat. Nothing here prints credentials.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const pgmod = require('postgres');
const postgres = pgmod.default || pgmod;

function fail(msg) { console.error(`STAGING RUN STOPPED: ${msg}`); process.exit(1); }
const need = ['DB_HOST', 'DB_NAME', 'DB_MIGRATOR_USER', 'DB_MIGRATOR_PASSWORD', 'BI_READER_PASSWORD', 'STAGING_EXPECT_DB_NAME'];
for (const k of need) if (!process.env[k]) fail(`missing environment variable ${k}`);
if (process.env.DB_NAME !== process.env.STAGING_EXPECT_DB_NAME) fail('DB_NAME is not the expected staging database name');
if (/engineeringos/i.test(process.env.DB_NAME) || /engineeringos/i.test(process.env.DB_HOST)) fail('target looks like the production database');
if (process.env.BI_READER_PASSWORD.length < 24) fail('BI_READER_PASSWORD is too short');

(async () => {
  const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false;
  const sql = postgres({ host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
    username: process.env.DB_MIGRATOR_USER, password: process.env.DB_MIGRATOR_PASSWORD, ssl, max: 1, onnotice: (n) => console.log(`  NOTICE ${n.message}`) });
  const [who] = await sql`select current_database() db, version() v, current_user u, (select rolsuper from pg_roles where rolname=current_user) su, (select rolcreaterole from pg_roles where rolname=current_user) cr`;
  console.log(`TARGET database=${who.db} user_is_superuser=${who.su} user_can_create_roles=${who.cr}`);
  console.log(`SERVER ${who.v}`);
  if (who.db !== process.env.STAGING_EXPECT_DB_NAME) fail('connected database name differs from the expected one');
  await sql.end();

  console.log('\n== STEP 1: migrations (existing runner) ==');
  const mig = spawnSync('node', [path.join(__dirname, '..', 'database', 'run-migrations.js')], { stdio: 'inherit', env: process.env });
  if (mig.status !== 0) fail('migration runner failed (see output above)');

  const sql2 = postgres({ host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
    username: process.env.DB_MIGRATOR_USER, password: process.env.DB_MIGRATOR_PASSWORD, ssl, max: 1, onnotice: (n) => console.log(`  NOTICE ${n.message}`) });
  console.log('\n== STEP 2: staging SQL ==');
  const dir = path.join(__dirname, 'sql');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    console.log(`  RUN   ${f}`);
    try { await sql2.unsafe(fs.readFileSync(path.join(dir, f), 'utf8')); console.log(`  OK    ${f}`); }
    catch (e) { fail(`${f}: ${e.message}`); }
  }
  console.log('\n== STEP 3: bi_reader password ==');
  await sql2`CREATE OR REPLACE FUNCTION pg_temp.set_role_password(role_name text, new_password text) RETURNS void AS $f$ BEGIN EXECUTE format('ALTER ROLE %I WITH PASSWORD %L', role_name, new_password); END; $f$ LANGUAGE plpgsql`;
  await sql2`SELECT pg_temp.set_role_password('bi_reader', ${process.env.BI_READER_PASSWORD})`;
  console.log('  OK    bi_reader password set from the generated secret');
  const mig2 = await sql2`select count(*)::int n, max(filename) last from _migrations where filename ~ '^[0-9]{3}_'`;
  const held = await sql2`select count(*)::int n from _migrations where filename like '127\_%' or filename like '128\_%'`;
  console.log(`  MIGRATIONS recorded=${mig2[0].n} last=${mig2[0].last} held_127_128_recorded=${held[0].n}`);
  await sql2.end();

  console.log('\n== STEP 4: security tests (as bi_reader) ==');
  process.env.BI_EXPECTED_VIEWS = '5'; // Phase 3: five approved views (Phase 2 had three)
  const { run } = require('./security-tests');
  const res = await run();
  if (res.failed) fail(`${res.failed} security test(s) failed`);
  console.log('\n== STEP 5: Phase 3 security tests ==');
  const p3 = await require('./security-tests-phase3').run();
  if (p3.failed) fail(`${p3.failed} Phase 3 security test(s) failed`);
  console.log('\n== STEP 6: independent KPI reference values (base tables) ==');
  await require('./independent-kpis').run();
  console.log('\nSTAGING RUN COMPLETE');
})().catch((e) => fail(e.message));
