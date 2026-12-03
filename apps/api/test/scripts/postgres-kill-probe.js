// Probe: what does the postgres.js pool do when every runtime connection is terminated?
// Compares the single-statement freshness lookup with the transaction pattern used by withTenant().
// DISPOSABLE LOCAL DATABASE ONLY (localhost, name containing "scratch" or "test"); it terminates backends.
//
//   PROBE_DB=m4os_scratch_authz PROBE_APP_PASSWORD=... PROBE_ADMIN_USER=... PROBE_ADMIN_PASSWORD=... \
//     node test/scripts/postgres-kill-probe.js <single|tx> <load|idle>
const postgres = require('postgres');
const [mode, when] = process.argv.slice(2);
const db = process.env.PROBE_DB;
if (!['single', 'tx'].includes(mode) || !['load', 'idle'].includes(when) || !/scratch|test/i.test(db || '')) {
  console.error('usage: PROBE_DB=<local scratch db> ... node postgres-kill-probe.js <single|tx> <load|idle>'); process.exit(2);
}
const uncaught = [];
process.on('unhandledRejection', (e) => uncaught.push('unhandledRejection: ' + e.message));
process.on('uncaughtException', (e) => uncaught.push('uncaughtException: ' + e.message));
const base = { host: '127.0.0.1', port: 5432, database: db, onnotice: () => {} };
const sql = postgres({ ...base, username: 'app_user', password: process.env.PROBE_APP_PASSWORD, max: 20 });
const admin = postgres({ ...base, username: process.env.PROBE_ADMIN_USER, password: process.env.PROBE_ADMIN_PASSWORD, max: 1 });
const C = '11111111-1111-4111-8111-111111111111';
const one = () => mode === 'tx'
  ? sql.begin(async (t) => { await t`SELECT set_config('app.current_company_id',${C},true)`; return t`SELECT 1`; })
  : sql`SELECT set_config('app.current_company_id',${C},true)`;
const within = (p, ms) => Promise.race([p.then(() => 'ok', () => 'err'), new Promise((r) => setTimeout(() => r('hung'), ms))]);
(async () => {
  if (when === 'idle') { await Promise.all(Array.from({ length: 100 }, one)); await new Promise((r) => setTimeout(r, 200)); }
  const load = when === 'load' ? Promise.all(Array.from({ length: 400 }, () => within(one(), 8000))) : Promise.resolve([]);
  if (when === 'load') await new Promise((r) => setTimeout(r, 20));
  await admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_user'`;
  const out = await load;
  await new Promise((r) => setTimeout(r, 1500));
  const after = await Promise.all(Array.from({ length: 50 }, () => within(one(), 8000)));
  console.log(`${mode} kill-${when}: hung=${out.filter((x) => x === 'hung').length} errors=${out.filter((x) => x === 'err').length} ` +
    `after 1.5s: ok=${after.filter((x) => x === 'ok').length}/50 hung=${after.filter((x) => x === 'hung').length} process-level=${uncaught.length}` +
    (uncaught.length ? ' ' + [...new Set(uncaught)].join(' | ') : ''));
  process.exit(0);
})();
