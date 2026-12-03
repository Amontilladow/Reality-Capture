// R13 driver comparison harness. DISPOSABLE LOCAL DB ONLY (hard-wired to m4os_scratch_authz on 127.0.0.1). Driver versions are installed as npm aliases (pg339, pg3410, pg400, pg411, pg420) in a directory OUTSIDE the repository; the repository dependency is untouched.
// Usage: node r13-driver-harness.mjs <alias> <tx|single> <load|idle|cycles>. PASS requires: no hung request, no unhandledRejection/uncaughtException, no tenant mismatch or leak, every post-recovery request OK.
import { createRequire } from 'module';
const [alias, mode, when] = process.argv.slice(2);
const db = 'm4os_scratch_authz';
const mod = await import(alias); const postgres = mod.default;
const fatal = [];
process.on('unhandledRejection', (e) => fatal.push('unhandledRejection: ' + (e && e.message)));
process.on('uncaughtException', (e) => fatal.push('uncaughtException: ' + (e && e.message)));
const base = { host: '127.0.0.1', port: 5432, database: db, onnotice: () => {} };
const sql = postgres({ ...base, username: 'app_user', password: 'scratch', max: 20, idle_timeout: 30, connect_timeout: 10 });
const admin = postgres({ ...base, username: 'scratch_admin', password: 'scratch', max: 1 });
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
// Each call sets a tenant context then reads it back; returns what the connection saw.
const one = (c) => mode === 'tx'
  ? sql.begin(async (t) => { await t`SELECT set_config('app.current_company_id',${c},true)`; const [r] = await t`SELECT current_setting('app.current_company_id', true) AS v`; return r.v; })
  : sql`SELECT set_config('app.current_company_id',${c},true) AS v`.then((r) => r[0].v);
const bare = () => sql`SELECT current_setting('app.current_company_id', true) AS v`.then((r) => r[0].v); // must never see a tenant
const within = (p, ms) => Promise.race([p.then((v) => ({ s: 'ok', v }), () => ({ s: 'err' })), new Promise((r) => setTimeout(() => r({ s: 'hung' }), ms))]);
const kill = () => admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='app_user' AND datname=${db}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let hung = 0, errs = 0, leaks = 0, postOk = 0, postTotal = 0, mismatched = 0;
async function round() {
  if (when === 'idle') { await Promise.all(Array.from({ length: 100 }, (_, i) => one(i % 2 ? A : B))); await sleep(200); }
  const tag = (i) => (i % 2 ? A : B);
  const load = when === 'idle' ? [] : Array.from({ length: 400 }, (_, i) => within(one(tag(i)), 8000).then((r) => ({ r, want: tag(i) })));
  if (when !== 'idle') await sleep(20);
  await kill();
  const out = await Promise.all(load);
  for (const { r, want } of out) { if (r.s === 'hung') hung++; else if (r.s === 'err') errs++; else if (r.v !== want) mismatched++; }
  await sleep(1500);
  const after = await Promise.all(Array.from({ length: 50 }, (_, i) => within(one(tag(i)), 8000).then((r) => ({ r, want: tag(i) }))));
  for (const { r, want } of after) { postTotal++; if (r.s === 'ok') { postOk++; if (r.v !== want) mismatched++; } }
  const bares = await Promise.all(Array.from({ length: 100 }, () => within(bare(), 8000)));
  for (const r of bares) if (r.s === 'ok' && r.v) leaks++;
}
const rounds = when === 'cycles' ? 3 : 1;
const t0 = Date.now();
for (let i = 0; i < rounds; i++) await round();
await sleep(500);
const pass = hung === 0 && fatal.length === 0 && leaks === 0 && mismatched === 0 && postOk === postTotal;
const ver = (await import('fs')).readFileSync(new URL(`./node_modules/${alias}/package.json`, import.meta.url)); 
console.log(JSON.stringify({ driver: JSON.parse(ver).version, mode, when, hung, errs, subsequentOk: `${postOk}/${postTotal}`, tenantMismatch: mismatched, tenantLeak: leaks, processLevel: [...new Set(fatal)], ms: Date.now() - t0, PASS: pass }));
process.exit(0);
