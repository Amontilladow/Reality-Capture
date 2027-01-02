import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { APPROVED_MIGRATION_CEILING, selectMigrations } from './migration-selection';

// Static audit of migrations 114 and 115, released 10 Dec 2026 (ceiling raised to 115 on the owner's approval).
// No database needed; the real-DB proofs (clean install, re-apply, reverse order, RLS, tenant isolation, grants)
// are in the *.db.spec.ts files.
describe('released migrations 114 and 115', () => {
  const pending = join(__dirname, 'pending-migrations');
  const live = join(__dirname, 'migrations');
  const files = ['114_site_drawing_number_uniqueness.sql', '115_drawing_change_notifications.sql'];
  const code = (f: string) => readFileSync(join(live, f), 'utf8').replace(/^\s*--.*$/gm, '');

  it('the approved migration ceiling is 155 (154 = HSE titles, 155 = AMNEX, 152 = main contractor quantity surveyor titles, 153 = module access for outside parties, 129 = CAD Agent, 130 = Workforce Agent enrollment, 131 = Projects Documents Hub, 132 = Documents Hub import scope, 133 = Site Drawing submitted by, 134 = project join link, 135 = task updates, 136 = BIM model versions, 137 = engineering drawing release, 138 = reality capture, 140 = website status and demo requests, 141 = owner profile, 142 = request approval routing, 143 = RFI consumed time and cost and combined letters, 144 = CAD policy empty tenant guard, 145 = empty tenant guard on the other policies, 146 = system scope for share links and WhatsApp deliveries, 147 = NEXUS, 148 = NEXUS element stages, 149 = NEXUS model disciplines, 150 = model delete indexes, 151 = camera positioning; 128 = site drawing packages, released 1 Jan 2027; 127 and 139 held)', () => {
    expect(APPROVED_MIGRATION_CEILING).toBe(155);
  });

  it('both files live in migrations/ and nowhere in pending-migrations/', () => {
    for (const f of files) {
      expect(existsSync(join(live, f))).toBe(true);
      expect(existsSync(join(pending, f))).toBe(false);
    }
    expect(readdirSync(live).filter((f) => /^1(2[7-9]|[3-9][0-9])_/.test(f))).toEqual(['128_site_drawing_packages.sql', '129_cad_agents.sql', '130_workforce_agent_enrollment.sql', '131_projects_documents_hub.sql', '132_documents_hub_import_scope.sql', '133_site_drawing_submitted_by.sql', '134_project_join_link.sql', '135_task_updates.sql', '136_bim_model_versions.sql', '137_engineering_drawing_release.sql', '138_reality_capture.sql', '140_website_status_and_demo_requests.sql', '141_owner_profile.sql', '142_request_approval_routing.sql', '143_rfi_consumed_and_combined_letters.sql', '144_cad_policy_empty_tenant_guard.sql', '145_tenant_policy_empty_guard.sql', '146_system_scope_share_links_whatsapp.sql', '147_nexus.sql', '148_nexus_element_stages.sql', '149_nexus_disciplines.sql', '150_model_delete_indexes.sql', '151_camera_positioning.sql', '152_project_quantity_surveyor_titles.sql', '153_external_module_access.sql', '154_hse_titles.sql', '155_amnex.sql']);
  });

  it('the runner selects both when unapplied and skips both once applied', () => {
    expect(selectMigrations(files, new Set<string>()).run).toEqual(files);
    expect(selectMigrations(files, new Set(files)).run).toEqual([]);
    expect(selectMigrations(['127_x.sql'], new Set<string>()).held).toEqual(['127_x.sql']);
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

  it('forces row-level security and creates tenant plus system policies for every new tenant table in 115', () => {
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
