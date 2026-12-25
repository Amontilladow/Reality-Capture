// Read-only report: evidence photos that migration 138 will not classify, and the five record tables that were
// empty in local testing. Changes nothing. Prints counts and record ids only (no names, titles or files).
// Works before and after the migration.
//
//   In the Render shell of engineeringos-api:  cd /app/apps/api && node /tmp/evidence-report.js
const req = require('module').createRequire(process.cwd() + '/package.json');
const pg = req('postgres');
const postgres = pg.default || pg;
const { buildPgSsl } = require(process.cwd() + '/dist/database/pg-ssl.js');

const env = process.env;
const sql = postgres({
  host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME,
  username: env.DB_MIGRATOR_USER || env.DB_USER, password: env.DB_MIGRATOR_PASSWORD || env.DB_PASSWORD,
  ssl: buildPgSsl({ ssl: env.DB_SSL, mode: env.DB_SSL_MODE, caCert: env.DB_CA_CERT }),
});

const LABELS = {
  A: 'Tagged automatically by migration 138 (Evidence title and linked)',
  B: 'LIKELY EVIDENCE, not tagged: untitled photo uploaded from a QA/QC record page',
  C: 'AMBIGUOUS: other untagged photo linked to a QA/QC record',
  D: 'AMBIGUOUS: linked to an issue within 5 minutes of upload, no Evidence title',
  E: 'Site photo attached to an issue later (leave as it is)',
  F: 'LIKELY RECOVERABLE: Evidence title, no link, exactly one matching issue or QA/QC record',
  G: 'AMBIGUOUS: Evidence title, no link, no single matching record',
};
const FIVE = ['rfi_attachments', 'site_drawings', 'site_drawing_revisions', 'capture_drawing_links', 'capture_element_links'];

(async () => {
  const found = {};
  const counts = Object.fromEntries(['captures', ...FIVE].map((t) => [t, 0]));
  await sql.begin('isolation level repeatable read read only', async (tx) => {
    await tx`SELECT set_config('app.system_bypass', 'true', true)`;
    const companies = await tx`SELECT id FROM companies ORDER BY id`;
    await tx`SELECT set_config('app.system_bypass', 'false', true)`;
    const [{ bypass }] = await tx`SELECT (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
    for (const { id } of bypass ? companies.slice(0, 1) : companies) {
      await tx`SELECT set_config('app.current_company_id', ${id}, true)`;
      for (const t of Object.keys(counts)) {
        const [r] = await tx`SELECT count(*)::int AS n FROM ${tx(t)}`;
        counts[t] += r.n;
      }
      const rows = await tx`
        WITH c AS (
          SELECT c.id, c.project_id, c.title, c.location_id, c.captured_by, c.created_at,
                 COALESCE(c.title LIKE 'Evidence: %', false) AS evidence_title,
                 (SELECT count(*) FROM qaqc_captures q WHERE q.capture_id = c.id) AS qaqc_links,
                 (SELECT count(*) FROM issue_captures i WHERE i.capture_id = c.id) AS issue_links,
                 EXISTS (SELECT 1 FROM qaqc_captures q WHERE q.capture_id = c.id AND q.added_by = c.captured_by
                           AND q.created_at - c.created_at < interval '5 minutes') AS qaqc_at_upload,
                 EXISTS (SELECT 1 FROM issue_captures i WHERE i.capture_id = c.id AND i.added_by = c.captured_by
                           AND i.created_at - c.created_at < interval '5 minutes') AS issue_at_upload
          FROM captures c
        ), orphan AS (
          SELECT c.id,
                 (SELECT count(*) FROM issues i WHERE i.project_id = c.project_id AND 'Evidence: ' || i.title = c.title
                    AND c.created_at BETWEEN i.created_at - interval '1 minute' AND i.created_at + interval '10 minutes')
               + (SELECT count(*) FROM qaqc_records r WHERE r.project_id = c.project_id AND 'Evidence: ' || r.subject = c.title
                    AND c.created_at BETWEEN r.created_at - interval '1 minute' AND r.created_at + interval '10 minutes') AS matches
          FROM c WHERE c.evidence_title AND c.qaqc_links = 0 AND c.issue_links = 0
        )
        SELECT c.id, CASE
            WHEN c.evidence_title AND c.qaqc_links + c.issue_links > 0 THEN 'A'
            WHEN c.evidence_title AND o.matches = 1 THEN 'F'
            WHEN c.evidence_title THEN 'G'
            WHEN c.qaqc_at_upload AND COALESCE(c.title, '') = '' AND c.location_id IS NULL AND c.issue_links = 0 THEN 'B'
            WHEN c.qaqc_links > 0 THEN 'C'
            WHEN c.issue_at_upload THEN 'D'
            ELSE 'E' END AS category
        FROM c LEFT JOIN orphan o ON o.id = c.id
        WHERE c.evidence_title OR c.qaqc_links + c.issue_links > 0`;
      for (const r of rows) (found[r.category] ||= []).push(r.id);
    }
    console.log(`companies ${companies.length}`);
  });
  console.log('\nRecord counts');
  for (const [t, n] of Object.entries(counts)) console.log(`  ${t} = ${n}`);
  console.log('\nEvidence photos');
  for (const [k, label] of Object.entries(LABELS)) console.log(`  ${k} ${(found[k] || []).length}  ${label}`);
  for (const k of ['B', 'C', 'D', 'F', 'G']) if (found[k]) console.log(`\n${k} ids:\n  ${found[k].sort().join('\n  ')}`);
  await sql.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
