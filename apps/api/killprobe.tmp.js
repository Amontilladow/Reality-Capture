const postgres = require('postgres');
const mode = process.argv[2];
let uncaught = [];
process.on('unhandledRejection', (e) => uncaught.push('unhandledRejection: ' + e.message));
process.on('uncaughtException', (e) => uncaught.push('uncaughtException: ' + e.message));
const sql = postgres({ host: '127.0.0.1', port: 5432, database: 'm4os_scratch_authz', username: 'app_user', password: 'scratch', max: 20, onnotice: () => {} });
const admin = postgres({ host: '127.0.0.1', port: 5432, database: 'm4os_scratch_authz', username: 'scratch_admin', password: 'scratch', max: 1, onnotice: () => {} });
const one = () => mode === 'tx'
  ? sql.begin(async (t) => { await t`SELECT set_config('app.current_company_id','11111111-1111-4111-8111-111111111111',true)`; return t`SELECT 1`; })
  : sql`SELECT set_config('app.current_company_id','11111111-1111-4111-8111-111111111111',true)`;
(async () => {
  const load = Promise.all(Array.from({ length: 400 }, () => one().then(() => 'ok', (e) => 'err:' + (e.code || e.message))));
  await new Promise((r) => setTimeout(r, 20));
  await admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_user'`;
  const out = await load; const t = {}; out.forEach((x) => (t[x] = (t[x] || 0) + 1));
  await new Promise((r) => setTimeout(r, 500));
  const after = await Promise.all(Array.from({ length: 30 }, () => one().then(() => 'ok', () => 'err')));
  console.log(mode, JSON.stringify(t), 'after-recovery ok:', after.filter((x) => x === 'ok').length + '/30', 'process-level errors:', JSON.stringify(uncaught));
  await sql.end(); await admin.end();
})();
