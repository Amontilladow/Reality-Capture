import type { DatabaseService } from '../../database/database.service';

// The project join link needs migration 134. Until it is released the column and table do not exist, and every query
// that names them would fail, so callers ask first. Only a "yes" is remembered, so the feature switches on by
// itself right after the migration runs, without a restart.
let ready = false;

export async function joinLinkColumnsReady(db: DatabaseService): Promise<boolean> {
  if (ready) return true;
  try {
    const rows = await db.withSystemBypass(sql => sql`
      SELECT 1 AS present FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'projects' AND column_name = 'join_code'
      UNION ALL
      SELECT 1 FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name = 'project_join_requests'
    `);
    ready = rows.length >= 2;
  } catch {
    // If the check itself cannot run, the join link stays off; nothing else may fail because of it.
    ready = false;
  }
  return ready;
}

export function resetJoinLinkReadyCache(): void {
  ready = false;
}
