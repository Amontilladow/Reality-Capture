import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { hasFullAccessByRole, isDraftingRole, type Actor, type ProjectPermission, type CompanyRole } from '@engineeringos/types';

// Single source of truth for "can this user do X on this project";
// previously duplicated near-verbatim in three places (ProjectPermissionGuard,
// RfisService.canManageRfiReview(), and IssuesService.isPermittedApprover(),
// the last of which didn't even consider project role at all, only company
// role; see hasProjectPermission()'s own call sites for how each was fixed
// to call through here instead of reimplementing the same three checks).
//
// Bypass order, matching what every one of those three call sites already
// agreed on independently: (1) super_admin always passes, (2) the project's
// own project_lead always passes; they run their own project without
// needing a company-wide title or an explicit grant, same as a real
// construction project lead would, (3) anyone else needs a matching row in
// project_permission_grants.
//
// The caller is passed as one object (the signed-in user, or this slice of
// it) rather than as separate positional ids, so a swapped user id and
// company role can no longer compile. companyRole stays as wide as before
// (CompanyRole | string) so no existing caller changes behaviour.
export type ProjectPermissionCaller = Pick<Actor, 'id' | 'companyId'> & { companyRole: CompanyRole | string };

@Injectable()
export class ProjectAuthorizationService {
  constructor(private readonly db: DatabaseService) {}

  async hasProjectPermission(
    user: ProjectPermissionCaller,
    projectId: string,
    permission: ProjectPermission,
  ): Promise<boolean> {
    const { companyId, companyRole, id: userId } = user;
    if (companyRole === 'super_admin') return true;
    // RFI permissions only; 'manage_project_records' (deletes) still needs a grant.
    // Draftsmen and BIM modelers raise RFIs but don't run or approve them (owner, 2 Jan 2027).
    if (permission === 'raise_rfis' && hasFullAccessByRole(companyRole)) return true;
    if ((permission === 'manage_rfis' || permission === 'approve_rfis') && hasFullAccessByRole(companyRole) && !isDraftingRole(companyRole)) return true;

    return this.db.withTenant(companyId, async (sql) => {
      const [membership] = await sql`
        SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}
      `;
      if (membership?.role === 'project_lead') return true;
      // Same bypass shape as project_lead above, narrower in scope: the
      // 'subcontractor' project role always holds 'raise_rfis' on its own
      // project, no explicit project_permission_grants row needed; lets a
      // DC add a subcontractor member and have them immediately able to
      // attach supporting files to their own RFIs (SubcontractorRfiAccessGuard
      // still enforces the "their own RFI only" ownership check this
      // permission alone can't express). Grants nothing else.
      if (permission === 'raise_rfis' && membership?.role === 'subcontractor') return true;

      const [grant] = await sql`
        SELECT id FROM project_permission_grants
        WHERE project_id = ${projectId} AND user_id = ${userId} AND permission = ${permission}
      `;
      return Boolean(grant);
    });
  }
}
