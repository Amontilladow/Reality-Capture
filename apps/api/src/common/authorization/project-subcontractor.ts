import type { DatabaseService } from '../../database/database.service';

/**
 * Is this user a 'subcontractor' member of this project? The one place that
 * question is asked: issue, RFI, submittal and QA/QC lists narrow a
 * subcontractor to their own records with it, and
 * SubcontractorRfiAccessService's guard checks use it too. A missing user
 * or project is "no", so callers can pass an optional viewer straight in.
 */
export async function isProjectSubcontractor(
  db: DatabaseService,
  companyId: string,
  projectId: string | undefined,
  userId: string | undefined,
): Promise<boolean> {
  if (!projectId || !userId) return false;
  const [member] = await db.withTenant(companyId, (sql) => sql`
    SELECT role FROM project_members
    WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
  `);
  return member?.role === 'subcontractor';
}
