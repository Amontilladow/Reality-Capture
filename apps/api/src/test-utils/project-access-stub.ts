import type { DatabaseService } from '../database/database.service';
import type { ProjectAccessService } from '../common/authorization/project-access.service';

/**
 * A ProjectAccessService whose assignee and participation checks are plain
 * project_members lookups through the given (mocked) DatabaseService, so specs
 * keep driving eligibility with a `FROM project_members` query stub.
 * canParticipate lets super_admin through, as the members-only rule did.
 */
export function projectAccessFromMembers(db: DatabaseService): ProjectAccessService {
  return {
    isAssignableUser: async (companyId: string, projectId: string, userId: string) => {
      const rows = await db.withTenant(companyId, (sql) => sql`
        SELECT 1 FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId} AND company_id = ${companyId}
      `);
      return rows.length > 0;
    },
    canParticipate: async (companyId: string, userId: string, companyRole: string, projectId: string) => {
      if (companyRole === 'super_admin') return true;
      const [membership] = await db.withTenant(companyId, (sql) => sql`
        SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}
      `);
      return !!membership;
    },
  } as unknown as ProjectAccessService;
}
