/**
 * Decides which migration files the pre-deploy runner may execute.
 *
 * Release control: the runner used to apply EVERY pending file it found, so merging a branch that
 * contained several migrations applied all of them in one deploy. A file whose numeric prefix is above
 * APPROVED_MIGRATION_CEILING is now HELD: listed in the log, never executed, never recorded. Raising the
 * ceiling is a code change that goes through review, so a migration can only run in the release that
 * explicitly raises it. Files at or below the ceiling behave exactly as before.
 *
 * 113 = share_transfers (additive: one new table for M4OS Share stored transfers, RLS like every tenant table; no existing data touched).
 * 112 = sticky_notes (additive: four nullable or defaulted columns on user_tasks). 111 = today_reminders_sent (additive, one new table). 110 = today_board_deferrals and 109 = caldav_calendar_provider (both additive; released 5 Dec 2026 on the owner's
 * explicit approval). 108 = engineering_library_and_private_vault (additive: six new tables, no existing data touched; released 3 Dec 2026).
 * 107 = api_key_project_scopes (applied 3 Dec 2026). 106 = company_registration_invites (released
 * separately, after 107, under its own approval). 114 and above stay HELD until a reviewed change raises
 * the ceiling.
 */
export const APPROVED_MIGRATION_CEILING = 113;

/** Numbers that must never run from this release even though they sit below the ceiling. Empty: 106 was released separately; 109 and above stay above the ceiling. */
export const HELD_MIGRATION_NUMBERS: ReadonlySet<number> = new Set<number>([]);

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
