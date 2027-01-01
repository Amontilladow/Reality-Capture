import { selectMigrations, migrationNumber, APPROVED_MIGRATION_CEILING, HELD_MIGRATION_NUMBERS } from './migration-selection';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

describe('selectMigrations (release control for the pre-deploy runner)', () => {
  const none = new Set<string>();
  it('runs pending files at or below the ceiling in filename order', () => {
    const p = selectMigrations(['002_b.sql', '001_a.sql', '003_c.sql'], none, 3);
    expect(p.run).toEqual(['001_a.sql', '002_b.sql', '003_c.sql']);
    expect(p.held).toEqual([]);
  });
  it('HOLDS every pending file above the ceiling: never run; 106 runs once released', () => {
    const p = selectMigrations(['105_x.sql', '106_y.sql', '107_z.sql', '108_w.sql'], new Set(['105_x.sql', '107_z.sql']), 107);
    expect(p.run).toEqual(['106_y.sql']);
    expect(p.held).toEqual(['108_w.sql']);
    expect(p.skipped).toEqual(['105_x.sql', '107_z.sql']);
  });
  it('a held file stays held even when it is the only pending one, and an applied file above the ceiling is only skipped', () => {
    expect(selectMigrations(['109_y.sql'], none, 107)).toEqual({ run: [], skipped: [], held: ['109_y.sql'] });
    expect(selectMigrations(['109_y.sql'], new Set(['109_y.sql']), 107)).toEqual({ run: [], skipped: ['109_y.sql'], held: [] });
    expect([...HELD_MIGRATION_NUMBERS].sort()).toEqual([127, 139]);
  });
  it('an unnumbered or malformed name is never approved implicitly; non-sql files are ignored', () => {
    expect(migrationNumber('notes.sql')).toBe(Number.POSITIVE_INFINITY);
    expect(selectMigrations(['notes.sql', 'readme.md', '001_a.sql'], none, 107)).toEqual({ run: ['001_a.sql'], skipped: [], held: ['notes.sql'] });
  });
  it('boundary: the ceiling itself is allowed, one above is held', () => {
    const p = selectMigrations(['107_a.sql', '108_b.sql'], none, 107);
    expect(p.run).toEqual(['107_a.sql']); expect(p.held).toEqual(['108_b.sql']);
  });
  it('REPOSITORY GUARD: the migrations directory contains no file above the approved ceiling', () => {
    const files = readdirSync(join(__dirname, 'migrations')).filter((f) => f.endsWith('.sql'));
    expect(files.filter((f) => migrationNumber(f) > APPROVED_MIGRATION_CEILING)).toEqual([]);
    expect(files.filter((f) => f.startsWith('106_'))).toEqual(['106_company_registration_invites.sql']);
    expect(files.some((f) => f.startsWith('107_'))).toBe(true);
  });
});

describe('migration 108 (Engineering Library + Private Vault) release control', () => {
  const files = readdirSync(join(__dirname, 'migrations')).filter((f) => f.endsWith('.sql'));
  it('is released: lives in the executed folder, nothing remains staged, and the ceiling covers it', () => {
    expect(files.filter((f) => f.startsWith('108_'))).toEqual(['108_engineering_library_and_private_vault.sql']);
    const staged = join(__dirname, 'pending-migrations');
    // Only 108 must be out of staging; later migrations (114+) legitimately wait there, held above the ceiling, until a reviewed change raises it.
    expect(existsSync(staged) ? readdirSync(staged).filter((f) => f.startsWith('108_')) : []).toEqual([]);
    expect(APPROVED_MIGRATION_CEILING).toBeGreaterThanOrEqual(108);
  });
  it('runs once when pending, and is skipped when already applied; anything above the ceiling stays held', () => {
    const f = '108_engineering_library_and_private_vault.sql';
    expect(selectMigrations([f], new Set<string>()).run).toEqual([f]);
    expect(selectMigrations([f], new Set([f])).run).toEqual([]);
    expect(selectMigrations([`${APPROVED_MIGRATION_CEILING + 1}_x.sql`], new Set<string>()).held).toEqual([`${APPROVED_MIGRATION_CEILING + 1}_x.sql`]);
  });
});

describe('held migrations: tenant policies', () => {
  const dir = join(__dirname, 'pending-migrations');
  it.each(readdirSync(dir).filter((f) => f.endsWith('.sql')))('%s guards the company setting against an empty value before casting it', (file) => {
    const s = readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '').replace(/''/g, "'").replace(/'\s*\n\s*'/g, '');
    const casts = s.match(/current_setting\('app\.current_company_id', true\)::UUID/gi) ?? [];
    const guarded = s.match(/CASE WHEN current_setting\('app\.current_company_id', true\) = '+ THEN false\s+ELSE company_id = current_setting\('app\.current_company_id', true\)::UUID END/gi) ?? [];
    expect(casts.length).toBeGreaterThan(0);
    expect(guarded).toHaveLength(casts.length);
  });
});

describe('migration 129 (CAD Agent) release control', () => {
  const dir = join(__dirname, 'migrations');
  it('is released alone: 129 runs, 127 stays held even though they sit below the ceiling', () => {
    expect(existsSync(join(dir, '129_cad_agents.sql'))).toBe(true);
    expect(existsSync(join(__dirname, 'pending-migrations', '129_cad_agents.sql'))).toBe(false);
    const p = selectMigrations(['127_mobile_push_devices.sql', '129_cad_agents.sql'], new Set<string>());
    expect(p.run).toEqual(['129_cad_agents.sql']);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive: nothing existing is dropped, truncated, deleted or rewritten', () => {
    const sql = readFileSync(join(dir, '129_cad_agents.sql'), 'utf8').replace(/^\s*--.*$/gm, '');
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bALTER\s+TABLE\s+(?!cad_|%I)/i);
  });
});

describe('migration 130 (Workforce Agent enrollment) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '130_workforce_agent_enrollment.sql';
  it('runs once the ceiling is 130, with 127 still held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive: only new columns, a new table and its policies', () => {
    const sql = readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b/i);
    for (const m of sql.matchAll(/ALTER\s+TABLE\s+(\w+)\s+(\w+(?:\s+\w+)?)/gi)) {
      expect(['ADD COLUMN', 'ENABLE ROW']).toContain(m[2].toUpperCase());
    }
    expect(sql).toMatch(/CREATE POLICY tenant_isolation ON workforce_agent_enrollment_codes/);
  });
});

describe('migration 131 (Projects Documents Hub) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '131_projects_documents_hub.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('runs once the ceiling is 131, with 127 still held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive: no table or column dropped, nothing truncated or deleted, no existing register row rewritten', () => {
    const s = sql();
    expect(s).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i);
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
    expect(s).not.toMatch(/\bUPDATE\s+(site_drawings|site_drawing_revisions|project_organizations)\b/i);
    for (const m of s.matchAll(/ALTER\s+TABLE\s+(\w+)\s+(\w+(?:\s+\w+)?)/gi)) {
      expect(['ADD COLUMN', 'ADD CONSTRAINT', 'ENABLE ROW', 'FORCE ROW']).toContain(m[2].toUpperCase());
    }
  });
  it('rebuilds the Site Drawings unique index under the same name, still skipped when legacy duplicates exist', () => {
    const s = sql();
    expect(s).toMatch(/DROP INDEX IF EXISTS site_drawings_project_number_unique;/);
    expect(s).toMatch(/CREATE UNIQUE INDEX site_drawings_project_number_unique\s+ON site_drawings \(project_id, site_drawing_number_key\(drawing_number\)\) WHERE document_category = 'SITE_DRAWING'/);
    expect(s).toMatch(/IF dup_groups = 0 THEN/);
    expect(s).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS site_documents_identity_unique/);
  });
  it('keeps the Site Drawings lock key of migration 114 so every existing path still serialises with the trigger', () => {
    expect(sql()).toContain("NEW.project_id::text || '|drawing-number|' || num_key");
  });
  it('touches no held migration', () => {
    expect(sql()).not.toMatch(/push_devices|site_drawing_packages/);
  });
});

describe('migration 132 (Documents Hub import scope) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '132_documents_hub_import_scope.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('runs once the ceiling is at least 132, with 127 still held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive and touches only the import batch table', () => {
    const s = sql();
    expect(s).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b/i);
    for (const m of s.matchAll(/ALTER\s+TABLE\s+(\w+)\s+(\w+(?:\s+\w+)?)/gi)) {
      expect(m[1]).toBe('site_drawing_import_batches');
      expect(['ADD COLUMN', 'ADD CONSTRAINT']).toContain(m[2].toUpperCase());
    }
    expect(s).toMatch(/document_category VARCHAR\(40\) NOT NULL DEFAULT 'SITE_DRAWING'/);
    expect(s).toMatch(/REFERENCES project_contractors \(id, project_id, party_type\)/);
  });
  it('touches no held migration', () => {
    expect(sql()).not.toMatch(/push_devices|site_drawing_packages/);
  });
});

describe('migration 133 (Site Drawing submitted by) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '133_site_drawing_submitted_by.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is released: runs, and 127 stays held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    expect(existsSync(join(__dirname, 'pending-migrations', file))).toBe(false);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('only re-creates the one check constraint and rewrites no rows', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b/i);
    expect(s.match(/ALTER\s+TABLE\s+(\w+)/gi)).toEqual(['ALTER TABLE site_drawings', 'ALTER TABLE site_drawings']);
    expect(s).toMatch(/submission_type IS NULL OR submission_type = 'subcontractor'/);
  });
});

describe('migration 134 (project join link) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '134_project_join_link.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is released: runs, and 127 stays held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    expect(existsSync(join(__dirname, 'pending-migrations', file))).toBe(false);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive only and rewrites no rows', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|COLUMN)\b/i);
  });
});

describe('migration 135 (task updates) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '135_task_updates.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is released by this ceiling: runs, and 127 stays held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive only: rewrites no rows, drops no table or column, keeps every old status', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|COLUMN)\b/i);
    expect(s).toMatch(/status IN \('todo', 'in_progress', 'blocked', 'done'\)/);
    expect(s).toMatch(/ENABLE ROW LEVEL SECURITY/);
  });
});

describe('migration 136 (BIM model versions) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '136_bim_model_versions.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is released by this change: runs, and 127 stays held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('only adds nullable columns and an index to bim_models', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|COLUMN)\b|ADD COLUMN[^;]*NOT NULL/i);
    expect(new Set(s.match(/ALTER\s+TABLE\s+(\w+)/gi))).toEqual(new Set(['ALTER TABLE bim_models']));
  });
});

describe('migration 137 (Engineering Drawing Assurance & Release) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '137_engineering_drawing_release.sql';
  const sql = () => readFileSync(join(dir, file), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is released by this change: runs, and 127 stays held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql']);
  });
  it('is additive: no table or column dropped, no row deleted, the only existing table altered is site_drawing_revisions', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bDROP\s+(TABLE|COLUMN)\b|ADD COLUMN[^;]*NOT NULL/i);
    const altered = new Set((s.match(/ALTER\s+TABLE\s+(\w+)\s+(ADD|DROP)\s+(COLUMN|CONSTRAINT)/gi) ?? []).map((m) => m.split(/\s+/)[2]));
    expect(altered).toEqual(new Set(['site_drawing_revisions']));
    expect(s).toMatch(/FORCE ROW LEVEL SECURITY/);
  });
});

describe('migration 139 (OpenInbox mail intake) release control', () => {
  const file = '139_openinbox_mail_intake.sql';
  const staged = join(__dirname, 'pending-migrations', file);
  const sql = () => readFileSync(staged, 'utf8').replace(/^\s*--.*$/gm, '');
  it('is HELD: staged in pending-migrations (never read by the runner), not in migrations, and held by number', () => {
    expect(existsSync(staged)).toBe(true);
    expect(existsSync(join(__dirname, 'migrations', file))).toBe(false);
    // The ceiling is above 139 since the website upgrade (140), so 139 is held by number as well.
    expect(APPROVED_MIGRATION_CEILING < 139 || HELD_MIGRATION_NUMBERS.has(139)).toBe(true);
    expect(selectMigrations([file], new Set<string>()).held).toEqual([file]);
  });
  it('is additive: new RLS tables, one CHECK re-created with one more value, no row changed', () => {
    const s = sql();
    expect(s).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|COLUMN)\b/i);
    for (const t of ['mail_intake_connections', 'mail_intake_addresses', 'mail_intake_items']) {
      expect(s).toMatch(new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`));
      expect(s).toMatch(new RegExp(`CREATE POLICY tenant_isolation ON ${t}`));
    }
    expect(s.match(/ALTER\s+TABLE\s+mail_accounts\s+\w+/gi)).toEqual(['ALTER TABLE mail_accounts DROP', 'ALTER TABLE mail_accounts ADD']);
    expect(s).toMatch(/provider IN \('microsoft', 'imap', 'openinbox'\)/);
  });
});

describe('migration 140 (website status page and demo requests) release control', () => {
  const dir = join(__dirname, 'migrations');
  const file = '140_website_status_and_demo_requests.sql';
  it('is released by this change: runs, while 127 and 139 stay held', () => {
    expect(existsSync(join(dir, file))).toBe(true);
    const p = selectMigrations(['127_mobile_push_devices.sql', '139_openinbox_mail_intake.sql', file], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql', '139_openinbox_mail_intake.sql']);
  });
});

describe('migration 128 (Site Drawing Hub package names and categories) release control', () => {
  const file = '128_site_drawing_packages.sql';
  it('is released: lives in migrations, nothing staged, off the held list, and runs while 127 and 139 stay held', () => {
    expect(existsSync(join(__dirname, 'migrations', file))).toBe(true);
    expect(existsSync(join(__dirname, 'pending-migrations', file))).toBe(false);
    expect(HELD_MIGRATION_NUMBERS.has(128)).toBe(false);
    const p = selectMigrations(['127_mobile_push_devices.sql', file, '139_openinbox_mail_intake.sql'], new Set<string>());
    expect(p.run).toEqual([file]);
    expect(p.held).toEqual(['127_mobile_push_devices.sql', '139_openinbox_mail_intake.sql']);
  });
});
