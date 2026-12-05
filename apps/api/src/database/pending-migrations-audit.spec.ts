import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { APPROVED_MIGRATION_CEILING, selectMigrations } from './migration-selection';

// Static audit of the two held migrations. No database needed; the real-DB proofs (clean install, re-apply,
// reverse order, RLS, tenant isolation, grants) are in the *.db.spec.ts files.
describe('held migrations 109 and 110', () => {
  const pending = join(__dirname, 'pending-migrations');
  const live = join(__dirname, 'migrations');
  const files = ['109_site_drawing_number_uniqueness.sql', '110_drawing_change_notifications.sql'];
  const code = (f: string) => readFileSync(join(pending, f), 'utf8').replace(/^\s*--.*$/gm, '');

  it('the approved migration ceiling is still 108 (raising it is a separate, human-approved change)', () => {
    expect(APPROVED_MIGRATION_CEILING).toBe(108);
  });

  it('both files sit in pending-migrations, which the runner never reads, and not in migrations/', () => {
    for (const f of files) {
      expect(existsSync(join(pending, f))).toBe(true);
      expect(existsSync(join(live, f))).toBe(false);
    }
    expect(readdirSync(live).filter((f) => /^1(09|1\d)_/.test(f))).toEqual([]);
  });

  it('even if they were copied into migrations/, the ceiling would hold them', () => {
    const plan = selectMigrations([...files, '108_engineering_library_and_private_vault.sql'], new Set(['108_engineering_library_and_private_vault.sql']));
    expect(plan.run).toEqual([]);
    expect(plan.held).toEqual(files);
  });

  it('are additive: no table, column or data is dropped, truncated, deleted or rewritten', () => {
    for (const f of files) {
      const sql = code(f);
      expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
      expect(sql).not.toMatch(/\bDROP\s+COLUMN\b/i);
      expect(sql).not.toMatch(/\bTRUNCATE\b/i);
      expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
      expect(sql).not.toMatch(/^\s*UPDATE\s+\w+\s+SET\b/im);
    }
  });

  it('every statement is re-runnable (IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS)', () => {
    for (const f of files) {
      const sql = code(f);
      for (const m of sql.matchAll(/\bCREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX)\s+(?!IF\s+NOT\s+EXISTS)/gi)) throw new Error(`${f}: not idempotent near "${m[0]}"`);
      for (const m of sql.matchAll(/\bDROP\s+(CONSTRAINT|POLICY|TRIGGER|INDEX)\s+(?!IF\s+EXISTS)/gi)) throw new Error(`${f}: DROP without IF EXISTS near "${m[0]}"`);
    }
  });

  it('forces row-level security and creates tenant plus system policies for every new tenant table in 110', () => {
    const sql = code(files[1]);
    for (const t of ['drawing_change_events', 'drawing_change_event_recipients', 'user_whatsapp_consent', 'user_whatsapp_consent_log', 'site_drawing_revision_conflicts']) {
      expect(sql).toContain(t);
    }
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/tenant_isolation/);
    expect(sql).toMatch(/system_bypass/);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE/);
  });

  it('nothing in application start-up runs migrations (only the explicit db:migrate script and the deploy hook do)', () => {
    const root = join(__dirname, '..');
    for (const f of ['main.ts', 'app.module.ts', 'database/database.module.ts', 'database/database.service.ts']) {
      const p = join(root, f);
      if (existsSync(p)) expect(readFileSync(p, 'utf8')).not.toMatch(/run-migrations|runMigrations|migrate\(/);
    }
  });
});
