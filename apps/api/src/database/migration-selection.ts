/**
 * Decides which migration files the pre-deploy runner may execute.
 *
 * A file runs only when its numeric prefix is at or below APPROVED_MIGRATION_CEILING and not listed in
 * HELD_MIGRATION_NUMBERS; anything else is HELD: listed in the log, never executed, never recorded. Raising the ceiling
 * or releasing a held number is a reviewed code change, so each migration runs only in the release that approves it.
 *
 * Per-migration release history: docs/release/migration-release-log.md (add an entry when changing either constant).
 */
export const APPROVED_MIGRATION_CEILING = 142;

/** Below the ceiling but not released: 127 (mobile push devices) and 128 (site drawing packages) wait for their own
 * reviewed release; 139 (OpenInbox mail intake) is held by number so moving its file out of pending-migrations/ alone can
 * never release it; 141 (owner profile) likewise, since NEXUS (142) raised the ceiling past it. A release removes its number from this list. */
export const HELD_MIGRATION_NUMBERS: ReadonlySet<number> = new Set<number>([127, 128, 139, 141]);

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
