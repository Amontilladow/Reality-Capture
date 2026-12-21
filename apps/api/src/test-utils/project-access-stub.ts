import type { DatabaseService } from '../database/database.service';
import type { ProjectAccessService } from '../common/authorization/project-access.service';

/**
 * A ProjectAccessService whose assignee check is a plain project_members
 * lookup through the given (mocked) DatabaseService, so specs keep driving
 * eligibility with a `FROM project_members` query stub.
 */
export function projectAccessFromMembers(db: DatabaseService): ProjectAccessService {
  return {
    isAssignableUser: async (companyId: string, projectId: string, userId: string) => {
      const rows = await db.withTenant(companyId, (sql) => sql`
        SELECT 1 FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
      `);
      return rows.length > 0;
    },
  } as unknown as ProjectAccessService;
}
