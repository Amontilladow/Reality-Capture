/**
 * Decides which migration files the pre-deploy runner may execute.
 *
 * Release control: the runner used to apply EVERY pending file it found, so merging a branch that
 * contained several migrations applied all of them in one deploy. A file whose numeric prefix is above
 * APPROVED_MIGRATION_CEILING is now HELD: listed in the log, never executed, never recorded. Raising the
 * ceiling is a code change that goes through review, so a migration can only run in the release that
 * explicitly raises it. Files at or below the ceiling behave exactly as before.
 *
 * 140 = website_status_and_demo_requests (additive: four new platform-level tables with system-bypass-only RLS, for the
 * public /status page and the /demo form; nothing existing touched). Merging the website upgrade PR releases it. 138
 * (Reality Capture, its own PR) and 139 (OpenInbox, kept in pending-migrations/) are not part of this release: 138 is not
 * on main yet (its PR raises the ceiling for itself), and 139 is in HELD_MIGRATION_NUMBERS as well as in
 * pending-migrations/, which the runner never reads.
 * 131 = projects_documents_hub (additive: one new RLS table project_contractors linked to project settings, three columns
 * on site_drawings with CHECKs and a composite foreign key, one nullable column on site_drawing_revisions, the drawing-number
 * trigger extended to the new categories with Site Drawings behaviour unchanged, the Site Drawings unique index rebuilt as
 * partial with the same "skip on legacy duplicates" safety, one new unique index; no existing row rewritten). Runs only when
 * the owner approves merging the Projects Documents Hub Phase 1 PR: merging this file releases it.
 * 130 = workforce_agent_enrollment (additive: one new RLS table for single-use Workforce Agent enrollment codes, two
 * nullable columns on devices, one defaulted column on workforce_privacy_settings; nothing existing changed). Released
 * only when the owner approves merging the workforce capture fix.
 * 129 = cad_agents (additive: four new RLS tables, two enums, three functions for the M4OS CAD Agent queue; nothing existing
 * touched; released 20 Dec 2026 on the owner's approval, "Keep on till it's live"). 127 and 128 are listed in
 * HELD_MIGRATION_NUMBERS so raising the ceiling to 129 releases 129 alone.
 * 116 = mail_centre_accounts (additive: one new table mail_accounts with RLS, no existing data touched; released 11 Dec 2026 on the owner's
 * approval; the Mail Centre stays off behind MAIL_CENTRE_ENABLED).
 * 115 = drawing_change_notifications (additive: five new RLS tables, nullable columns on notifications and
 * notification_whatsapp_deliveries, a widened status check) and 114 = site_drawing_number_uniqueness (additive: function,
 * trigger, unique index only when no legacy duplicates exist; no data changed). Both released 10 Dec 2026 on the owner's
 * explicit approval, because the PR #250 code already live refuses drawing changes without them.
 * 113 = share_transfers (additive: one new table for M4OS Share stored transfers, RLS like every tenant table; no existing data touched).
 * 112 = sticky_notes (additive: four nullable or defaulted columns on user_tasks). 111 = today_reminders_sent (additive, one new table). 110 = today_board_deferrals and 109 = caldav_calendar_provider (both additive; released 5 Dec 2026 on the owner's
 * explicit approval). 108 = engineering_library_and_private_vault (additive: six new tables, no existing data touched; released 3 Dec 2026).
 * 121 = technical_coordinator (additive: one new company_role_enum value; pilot day, 14 Dec 2026).
 * 126 = meetings project room (additive: one defaulted column and one partial unique index on meetings; 17 Dec 2026).
 * 125 = meetings (additive: three new tables with row-level security, nothing existing touched; Communication & Meetings, 17 Dec 2026).
 * 124 = task_delegation (additive: nullable user_tasks.assigned_by; pilot, 16 Dec 2026).
 * 123 = arch_bim_coordinator_mech_general (additive: three new company_role_enum values; pilot, 16 Dec 2026).
 * 122 = supervision_consultant_slot (additive: four CHECK constraints re-created with one more value; pilot, 16 Dec 2026).
 * 107 = api_key_project_scopes (applied 3 Dec 2026). 106 = company_registration_invites (released
 * separately, after 107, under its own approval). 117 to 126 were reviewed and
 * released; 127 and above stay HELD until a reviewed change raises the ceiling.
 * 138 = reality_capture (additive: captures.origin, drawings.camera_map, bim_models.building_id/level_id,
 * capture_points.model_id, one new RLS table plan_registrations; existing evidence photos and camera plans are classified,
 * nothing is deleted or moved). Merging the Reality Capture module PR releases it, so it runs only on the owner's word.
 * 137 = engineering_drawing_release (EDAR, additive: one nullable column with a CHECK on site_drawing_revisions, eight new
 * RLS tables for review cycles, consultant comments, per-drawing actions, evidence, immutable release records, events and
 * project settings, one system-only backfill report table, triggers that keep the M4 release status honest on every register
 * path, and a backfill that puts every current Site Drawing into Pending Engineering Review (A/B) or On Hold (others); no
 * existing row deleted, no identity rule changed). Merging the EDAR PR releases it, so it runs only on the owner's word.
 * 136 = bim_model_versions (additive: six nullable columns and one partial index on bim_models, so an edited IFC model is
 * saved as a new linked version; no existing row changed). Merging the IFC editing PR releases it.
 * 135 = task_updates (additive: user_tasks status CHECK re-created with one more value 'blocked', one new RLS table
 * user_task_updates for a delegated task's answers and status history; no existing row changed). Merging the PR that raised
 * the ceiling to 135 releases it, so it runs only on the owner's word.
 * 134 = project_join_link (additive: one nullable column and partial unique index on projects, one new RLS table project_join_requests; no existing data touched; released 23 Dec 2026 on the owner's explicit approval).
 * 133 = site_drawing_submitted_by (one CHECK constraint on site_drawings re-created so a Site Drawing may carry 'subcontractor';
 * NULL stays Main Contractor; no data changed; released 22 Dec 2026 on the owner's explicit approval).
 * 132 = documents_hub_import_scope (additive: four columns, two CHECKs and one composite key on
 * site_drawing_import_batches, so a ZIP import fills one category with its contractor; existing batches default to
 * Site Drawings). Merging the PR that raised the ceiling to 132 releases it.
 */
export const APPROVED_MIGRATION_CEILING = 140;

/** Numbers that must never run from this release even though they sit below the ceiling: 127 (mobile push devices) and
 * 128 (site drawing packages) wait for their own reviewed release; the ceiling went to 129 for the CAD Agent only.
 * 139 (OpenInbox mail intake) stays held, now also by number, because the ceiling went to 140 for the website upgrade:
 * moving its file out of pending-migrations/ alone must never release it. Its own release removes it from this list. */
export const HELD_MIGRATION_NUMBERS: ReadonlySet<number> = new Set<number>([127, 128, 139]);

export function migrationNumber(filename: string): number {
  const m = /^(\d{3})_/.exec(filename);
  return m ? parseInt(m[1], 10) : Number.POSITIVE_INFINITY; // an unnumbered file is never approved implicitly
}

export interface MigrationPlan { run: string[]; skipped: string[]; held: string[] }

export function selectMigrations(files: string[], applied: ReadonlySet<string>, ceiling: number = APPROVED_MIGRATION_CEILING): MigrationPlan {
  const plan: MigrationPlan = { run: [], skipped: [], held: [] };
  for (const f of [...files].filter((x) => x.endsWith('.sql')).sort()) {
    if (applied.has(f)) plan.skipped.push(f);
    else if (migrationNumber(f) > ceiling || HELD_MIGRATION_NUMBERS.has(migrationNumber(f))) plan.held.push(f);
    else plan.run.push(f);
  }
  return plan;
}
