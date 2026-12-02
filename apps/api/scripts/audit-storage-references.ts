/**
 * READ-ONLY audit of existing storage references (security remediation, Phase 1B).
 *
 *   pnpm --filter api exec ts-node scripts/audit-storage-references.ts [outFile.csv]
 *
 * Safety properties:
 *  - Runs inside `BEGIN READ ONLY`: Postgres itself rejects any INSERT/UPDATE/DELETE/DDL.
 *  - Only SELECTs. It never touches object storage (no HEAD, GET, PUT or DELETE).
 *  - Prints counts and writes a CSV of findings (table, column, row id, company, project, issue,
 *    key) for a human to review. Nothing is repaired or deleted by this tool.
 *  - Run it against a read replica or a restored backup, with a database role that has SELECT only.
 *    It sets the transaction-local RLS bypass flag so it can see all tenants; that is a no-op write
 *    to a session setting, not to data. Never run it as part of a deploy.
 */
import { writeFileSync } from 'fs';
import { join } from 'path';
import postgres from 'postgres';
import * as dotenv from 'dotenv';
import { auditRows, summarize, type AuditRow } from '../src/modules/storage/storage-reference-audit';

dotenv.config({ path: join(__dirname, '../.env.local') });
dotenv.config({ path: join(__dirname, '../.env') });

// [table, key column, SQL that yields (id, company_id, project_id, key) rows]
const SOURCES: Array<{ table: string; column: string; sql: string }> = [
  { table: 'documents', column: 'storage_key', sql: `SELECT id::text AS id, company_id::text AS company_id, project_id::text AS project_id, storage_key AS key FROM documents WHERE storage_key IS NOT NULL` },
  { table: 'drawings', column: 'storage_key', sql: `SELECT id::text, company_id::text, project_id::text, storage_key AS key FROM drawings WHERE storage_key IS NOT NULL` },
  { table: 'drawings', column: 'thumbnail_key', sql: `SELECT id::text, company_id::text, project_id::text, thumbnail_key AS key FROM drawings WHERE thumbnail_key IS NOT NULL` },
  { table: 'captures', column: 'original_key', sql: `SELECT id::text, company_id::text, project_id::text, original_key AS key FROM captures WHERE original_key IS NOT NULL` },
  { table: 'capture_renditions', column: 'storage_key', sql: `SELECT r.id::text, r.company_id::text, c.project_id::text, r.storage_key AS key FROM capture_renditions r JOIN captures c ON c.id = r.capture_id` },
  { table: 'bim_models', column: 'storage_key', sql: `SELECT id::text, company_id::text, project_id::text, storage_key AS key FROM bim_models WHERE storage_key IS NOT NULL` },
  { table: 'bim_models', column: 'fragments_storage_key', sql: `SELECT id::text, company_id::text, project_id::text, fragments_storage_key AS key FROM bim_models WHERE fragments_storage_key IS NOT NULL` },
  { table: 'issues', column: 'screenshot_storage_key', sql: `SELECT id::text, company_id::text, project_id::text, screenshot_storage_key AS key FROM issues WHERE screenshot_storage_key IS NOT NULL` },
  { table: 'issue_activities', column: 'attachment_url', sql: `SELECT a.id::text, a.company_id::text, i.project_id::text, a.attachment_url AS key FROM issue_activities a JOIN issues i ON i.id = a.issue_id WHERE a.attachment_url IS NOT NULL` },
  { table: 'rfi_attachments', column: 'storage_key', sql: `SELECT a.id::text, a.company_id::text, r.project_id::text, a.storage_key AS key FROM rfi_attachments a JOIN rfis r ON r.id = a.rfi_id` },
  { table: 'qaqc_attachments', column: 'storage_key', sql: `SELECT a.id::text, a.company_id::text, q.project_id::text, a.storage_key AS key FROM qaqc_attachments a JOIN qaqc_records q ON q.id = a.qaqc_id` },
  { table: 'snag_activities', column: 'attachment_url', sql: `SELECT a.id::text, a.company_id::text, s.project_id::text, a.attachment_url AS key FROM snag_activities a JOIN snag_items s ON s.id = a.snag_item_id WHERE a.attachment_url IS NOT NULL` },
  { table: 'site_drawing_revisions', column: 'storage_key', sql: `SELECT id::text, company_id::text, project_id::text, storage_key AS key FROM site_drawing_revisions WHERE storage_key IS NOT NULL` },
  { table: 'site_drawing_import_batches', column: 'storage_key', sql: `SELECT id::text, company_id::text, project_id::text, storage_key AS key FROM site_drawing_import_batches` },
  { table: 'gis_prep_jobs', column: 'source_storage_key', sql: `SELECT id::text, company_id::text, project_id::text, source_storage_key AS key FROM gis_prep_jobs` },
  { table: 'projects', column: 'logo_storage_key', sql: `SELECT id::text, company_id::text, id::text AS project_id, logo_storage_key AS key FROM projects WHERE logo_storage_key IS NOT NULL` },
  { table: 'projects', column: 'stamp_storage_key', sql: `SELECT id::text, company_id::text, id::text AS project_id, stamp_storage_key AS key FROM projects WHERE stamp_storage_key IS NOT NULL` },
  { table: 'project_organizations', column: 'logo_storage_key', sql: `SELECT id::text, company_id::text, project_id::text, logo_storage_key AS key FROM project_organizations WHERE logo_storage_key IS NOT NULL` },
  { table: 'workforce_screenshots', column: 'storage_key', sql: `SELECT id::text, company_id::text, NULL::text AS project_id, storage_key AS key FROM workforce_screenshots` },
];

async function main() {
  const out = process.argv[2] ?? 'storage-reference-audit.csv';
  const sql = postgres({
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    database: process.env.DB_NAME ?? 'engineeringos',
    username: process.env.DB_AUDIT_USER ?? process.env.DB_USER ?? 'postgres',
    password: process.env.DB_AUDIT_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres',
    ssl: process.env.DB_SSL === 'true' ? 'require' : false,
    max: 1,
    transform: postgres.camel,
  });
  const rows: AuditRow[] = [];
  const skipped: string[] = [];
  try {
    await sql.begin('read only', async (tx) => {
      await tx`SELECT set_config('app.system_bypass', 'true', true)`;
      for (const s of SOURCES) {
        // A savepoint per source so one missing table/column (older schema) does not abort the audit.
        try {
          const res = await tx.savepoint((sp) => sp.unsafe(s.sql));
          for (const r of res as unknown as Array<{ id: string; companyId: string; projectId: string | null; key: string | null }>) {
            rows.push({ table: s.table, column: s.column, rowId: r.id, companyId: r.companyId, projectId: r.projectId, key: r.key });
          }
        } catch (e) {
          skipped.push(`${s.table}.${s.column}: ${(e as Error).message}`);
        }
      }
    });
  } finally {
    await sql.end();
  }
  const findings = auditRows(rows);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  writeFileSync(out, ['issue,table,column,row_id,company_id,project_id,key,detail', ...findings.map((f) => [f.issue, f.table, f.column, f.rowId, f.companyId, f.projectId, f.key, f.detail].map(esc).join(','))].join('\n') + '\n');
  console.log(`References examined: ${rows.length}. Findings: ${findings.length}`, summarize(findings));
  if (skipped.length) console.log('Sources skipped (schema differs):\n  ' + skipped.join('\n  '));
  console.log(`Details written to ${out}. Nothing was modified.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
