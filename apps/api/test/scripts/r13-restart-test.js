// R13 evidence script. DISPOSABLE LOCAL CLUSTER ONLY (hard-wired to 127.0.0.1 and m4os_scratch_authz; the restart test restarts the local PostgreSQL service). Paths point at a scratch copy outside the repository.
// R13 service-restart test. DISPOSABLE LOCAL CLUSTER ONLY. Uses the REAL DatabaseService.withTenant from the built API (dist) with the production pool options.
// usage: node restart.js <fast|immediate>
const path = require('path'); const { execSync } = require('child_process');
const DIST = '/tmp/r13/repo420/apps/api/dist/database/database.service.js';
const postgres = require('/tmp/r13/repo420/apps/api/node_modules/postgres'); const pg = postgres.default || postgres;
const { DatabaseService } = require(DIST);
const mode = process.argv[2] || 'fast';
const fatal = []; process.on('unhandledRejection', (e) => fatal.push('unhandledRejection: ' + (e && e.message))); process.on('uncaughtException', (e) => fatal.push('uncaughtException: ' + (e && e.message)));
const sql = pg({ host: '127.0.0.1', port: 5432, database: 'm4os_scratch_authz', username: 'app_user', password: 'scratch', max: 20, idle_timeout: 30, connect_timeout: 10, connection: { statement_timeout: 60000 }, transform: pg.camel, onnotice: () => {} });
const db = new DatabaseService(sql);
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const T0 = Date.now(); const ev = []; let hung = 0, mismatch = 0, stop = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function worker(i) {
  const c = i % 2 ? A : B;
  while (!stop) {
    const t = Date.now();
    const p = db.withTenant(c, async (tx) => { await tx`SELECT pg_sleep(0.02)`; return tx`SELECT id FROM companies`; })
      .then((rows) => ({ ok: true, own: rows.length === 1 && rows[0].id === c }), (e) => ({ ok: false, e: e.code || e.message }));
    const r = await Promise.race([p, sleep(20000).then(() => ({ hung: true }))]);
    if (r.hung) { hung++; return; }
    if (r.ok && !r.own) mismatch++;
    ev.push({ t: t - T0, ok: r.ok, ms: Date.now() - t });
    if (!r.ok) await sleep(50);
  }
}
(async () => {
  const workers = Array.from({ length: 60 }, (_, i) => worker(i));
  await sleep(3000);
  const rs = Date.now() - T0; execSync(`pg_ctlcluster 16 main restart -m ${mode}`, { stdio: 'ignore' }); const re = Date.now() - T0;
  await sleep(14000); stop = true; await Promise.race([Promise.all(workers), sleep(25000)]);
  const after = ev.filter((e) => e.t > re + 3000); const okAfter = after.filter((e) => e.ok).length;
  const firstOk = ev.filter((e) => e.t >= re && e.ok).map((e) => e.t - re)[0];
  const bare = await Promise.all(Array.from({ length: 100 }, () => sql`SELECT current_setting('app.current_company_id', true) AS v`.then((r) => r[0].v, () => 'ERR')));
  const leaks = bare.filter((v) => v && v !== 'ERR').length;
  const errorsTotal = ev.filter((e) => !e.ok).length; const before = ev.filter((e) => e.t < rs).length, errsDuring = ev.filter((e) => e.t >= rs && e.t < re + 3000 && !e.ok).length;
  const slow = Math.max(0, ...ev.map((e) => e.ms));
  const pass = hung === 0 && fatal.length === 0 && mismatch === 0 && leaks === 0 && okAfter > 0 && okAfter === after.length;
  console.log(JSON.stringify({ mode, requestsBefore: before, restartTookMs: re - rs, errorsTotal, errorsDuringOutage: errsDuring, firstSuccessAfterMs: firstOk, afterRecovery: `${okAfter}/${after.length}`, hung, tenantMismatch: mismatch, tenantLeak: leaks, processLevel: [...new Set(fatal)], slowestMs: slow, PASS: pass }));
  process.exit(0);
})();
