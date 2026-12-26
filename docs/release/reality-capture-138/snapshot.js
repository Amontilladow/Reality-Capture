// Read-only snapshot of every record migration 138 could touch: row count and an order-independent checksum
// per table. Run it before and after the release, then compare the two outputs. It changes nothing.
//
//   In the Render shell of engineeringos-api:  cd /app/apps/api && node /tmp/snapshot.js > /tmp/before.txt
//
// Row-level security is forced even for the database owner, so it reads one company at a time.
const req = require('module').createRequire(process.cwd() + '/package.json');
const pg = req('postgres');
const postgres = pg.default || pg;
const { buildPgSsl } = require(process.cwd() + '/dist/database/pg-ssl.js');

// table -> columns that migration 138 adds (left out, so "before" and "after" are comparable).
const TABLES = {
  drawings: ['camera_map'], locations: [], buildings: [], levels: [],
  captures: ['origin'], capture_renditions: [], capture_points: ['model_id'],
  capture_drawing_links: [], capture_element_links: [],
  issues: [], issue_activities: [], issue_captures: [], qaqc_records: [], qaqc_captures: [], qaqc_attachments: [], rfi_attachments: [],
  bim_models: ['building_id', 'level_id'], bim_elements: [],
  site_drawings: [], site_drawing_revisions: [],
};

const env = process.env;
const sql = postgres({
  host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME,
  username: env.DB_MIGRATOR_USER || env.DB_USER, password: env.DB_MIGRATOR_PASSWORD || env.DB_PASSWORD,
  ssl: buildPgSsl({ ssl: env.DB_SSL, mode: env.DB_SSL_MODE, caCert: env.DB_CA_CERT }),
});

(async () => {
  const total = {};
  await sql.begin('isolation level repeatable read read only', async (tx) => {
    await tx`SELECT set_config('app.system_bypass', 'true', true)`;
    const companies = await tx`SELECT id FROM companies ORDER BY id`;
    await tx`SELECT set_config('app.system_bypass', 'false', true)`;
    // A role that bypasses row security already sees every company at once; reading per company would repeat rows.
    const [{ bypass }] = await tx`SELECT (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
    for (const { id } of bypass ? companies.slice(0, 1) : companies) {
      await tx`SELECT set_config('app.current_company_id', ${id}, true)`;
      for (const [table, added] of Object.entries(TABLES)) {
        const [r] = await tx`
          SELECT count(*)::text AS n,
                 COALESCE(sum(hashtextextended((to_jsonb(t) - ${added}::text[])::text, 0)::numeric), 0)::text AS h
          FROM ${tx(table)} t`;
        const s = (total[table] ||= { n: 0n, h: 0n });
        s.n += BigInt(r.n);
        s.h += BigInt(r.h);
      }
    }
    console.log(`companies ${companies.length}`);
  });
  for (const [table, s] of Object.entries(total)) console.log(`${table} rows=${s.n} checksum=${s.h}`);
  await sql.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
