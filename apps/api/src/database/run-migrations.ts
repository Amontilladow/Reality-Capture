/**
 * Migration runner: executes all SQL migration files in order.
 * Called by: pnpm db:migrate
 *
 * Strategy: tracks applied migrations in the _migrations table.
 * Safe to run multiple times; skips already-applied migrations.
 */
import { readdir, readFile } from 'fs/promises';
import { sendOwnerAlert } from '../common/alerts/owner-alert';
import { join } from 'path';
import postgres from 'postgres';
import * as dotenv from 'dotenv';
import { selectMigrations, APPROVED_MIGRATION_CEILING } from './migration-selection';
import { purgePreLaunchFiles, s3FromEnv, TASK_NAME as PURGE_TASK_NAME } from './purge-pre-launch-files';
import { buildPgSsl } from './pg-ssl';

// __dirname is apps/api/src/database: two levels up is apps/api, where
// .env.local/.env actually live. This was previously '../../../../' (four
// levels, landing at the repo root, which has no such file): silently
// falling through to this script's hardcoded default of port 5432 instead
// of whatever apps/api/.env.local actually specifies. On a machine with
// nothing else on 5432 this default happens to match docker-compose's own
// default and the bug is invisible; it broke the moment anything else
// (e.g. an unrelated native Postgres install) was also listening there.
dotenv.config({ path: join(__dirname, '../../.env.local') });
dotenv.config({ path: join(__dirname, '../../.env') });

const MIGRATIONS_DIR = join(__dirname, 'migrations');

async function runMigrations() {
  // Migrations need to run as whatever role owns the tables (or a superuser);
  // that's a different identity from the one the running application should use
  // at runtime once migration 052 makes app_user RLS-subject. Falls
  // back to DB_USER/DB_PASSWORD when DB_MIGRATOR_* is unset, so a single-
  // credential setup (local dev, anyone who hasn't adopted the split yet) keeps
  // working exactly as before.
  const migratorUser     = process.env.DB_MIGRATOR_USER     ?? process.env.DB_USER     ?? 'postgres';
  const migratorPassword = process.env.DB_MIGRATOR_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres';

  const sql = postgres({
    host:     process.env.DB_HOST     ?? 'localhost',
    port:     parseInt(process.env.DB_PORT ?? '5432', 10),
    database: process.env.DB_NAME     ?? 'engineeringos',
    username: migratorUser,
    password: migratorPassword,
    // Same TLS mode as the app pool; see pg-ssl.ts.
    ssl: buildPgSsl({
      ssl: process.env.DB_SSL,
      mode: process.env.DB_SSL_MODE,
      caCert: process.env.DB_CA_CERT,
    }),
    max:      1,
  });

  try {
    // Ensure migration registry exists
    await sql`
      CREATE TABLE IF NOT EXISTS _migrations (
        id         SERIAL PRIMARY KEY,
        filename   VARCHAR(255) NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      )
    `;

    // Get already-applied migrations
    const applied = await sql`SELECT filename FROM _migrations ORDER BY filename`;
    const appliedSet = new Set(applied.map(r => r.filename as string));

    // Read all .sql files sorted alphabetically (001_, 002_, 003_ prefix pattern).
    // Only files at or below APPROVED_MIGRATION_CEILING may run (see migration-selection.ts): anything
    // above is HELD and reported, so a branch carrying an unapproved migration cannot apply it by deploying.
    console.log(`  node ${process.version}; approved migration ceiling ${APPROVED_MIGRATION_CEILING}`);
    const files = await readdir(MIGRATIONS_DIR);
    const plan = selectMigrations(files, appliedSet);
    for (const f of plan.skipped) console.log(`  SKIP  ${f} (already applied)`);
    for (const f of plan.held) console.warn(`  HELD  ${f} (held: above the approved ceiling ${APPROVED_MIGRATION_CEILING} or explicitly held; not executed)`);

    let ran = 0;
    for (const filename of plan.run) {
      const filePath = join(MIGRATIONS_DIR, filename);
      const content  = await readFile(filePath, 'utf-8');

      console.log(`  RUN   ${filename}`);
      await sql.unsafe(content);
      await sql`INSERT INTO _migrations (filename) VALUES (${filename}) ON CONFLICT DO NOTHING`;
      ran++;
      console.log(`  OK    ${filename}`);
    }

    if (ran === 0) {
      console.log('\nAll migrations already applied — database is up to date.');
    } else {
      console.log(`\n${ran} migration(s) applied successfully.`);
    }

    // One-time file-storage task (see purge-pre-launch-files.ts). Recorded in
    // _migrations like a migration so it runs once. Never blocks a deploy: if
    // storage isn't configured or a call fails, it logs and is retried on the
    // next deploy.
    if (!appliedSet.has(PURGE_TASK_NAME)) {
      const storage = s3FromEnv();
      if (!storage) {
        console.log(`  SKIP  ${PURGE_TASK_NAME} (object storage not configured)`);
      } else {
        try {
          // companies forces row-level security even for its owner; the
          // system_bypass policy (migration 057) lets this read see every row.
          const companies = await sql.begin(async (tx) => {
            await tx`SELECT set_config('app.system_bypass', 'true', true)`;
            return tx`SELECT id FROM companies`;
          });
          const liveCompanyIds = new Set(companies.map((c) => String(c.id)));
          const deleted = await purgePreLaunchFiles({ ...storage, liveCompanyIds });
          await sql`INSERT INTO _migrations (filename) VALUES (${PURGE_TASK_NAME}) ON CONFLICT DO NOTHING`;
          console.log(`  OK    ${PURGE_TASK_NAME} (${deleted} file(s) deleted)`);
        } catch (err) {
          console.warn(`  WARN  ${PURGE_TASK_NAME} failed; will retry on the next deploy:`, err);
        }
      }
    }

    // Keep app_user's password in sync with whatever the running application
    // will actually connect with (DB_PASSWORD), using the migrator connection's
    // privilege to do it. ALTER ROLE ... PASSWORD does not accept a bind
    // parameter directly (confirmed by hand: Postgres rejects `ALTER ROLE x
    // WITH PASSWORD $1` with a syntax error, even via the extended query
    // protocol): a session-local SQL function is the safe way to pass the
    // password through as a real, parameterized function argument rather than
    // interpolating it into a SQL string. format('%L', ...) inside the
    // function does the actual literal-quoting server-side.
    if (process.env.DB_PASSWORD) {
      await sql`
        CREATE OR REPLACE FUNCTION pg_temp.set_role_password(role_name text, new_password text)
        RETURNS void AS $f$
        BEGIN
          EXECUTE format('ALTER ROLE %I WITH PASSWORD %L', role_name, new_password);
        END;
        $f$ LANGUAGE plpgsql
      `;
      await sql`SELECT pg_temp.set_role_password('app_user', ${process.env.DB_PASSWORD})`;
      console.log('  OK    synced app_user password');
    }
  } catch (error) {
    console.error('\nMigration failed:', error);
    await alertMigrationFailed(error);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

/**
 * Phone alert to the owner (OWNER_ALERT_NTFY_URL, see common/alerts/owner-alert.ts): Render keeps the previous version
 * running after a failed pre-deploy, so without this a blocked release goes unnoticed. Sends only the error code or
 * class, never the message (it can carry SQL or connection details).
 */
async function alertMigrationFailed(error: unknown): Promise<void> {
  const code = (error as { code?: unknown })?.code;
  const kind = typeof code === 'string' && /^[A-Z0-9_]{2,60}$/.test(code) ? code : error instanceof Error ? error.name : 'unknown error';
  await sendOwnerAlert({
    title: 'M4OS deploy blocked: database update failed',
    message: `The pre-deploy migration failed (${kind}). The previous version keeps running. Check the engineeringos-api deploy log in Render.`,
    priority: 'high',
    tags: ['warning'],
  });
}

runMigrations().catch(err => {
  console.error(err);
  process.exit(1);
});
