import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import {
  getOrgCategory, categoryCan, hasFullAccessByRole, isDraftingRole,
  type CompanyRole, type OrgModule, type OrgAction,
} from '@engineeringos/types';

// Whether a user's organizational category grants an action on a module.
// Bypass: super_admin, engineering_manager, and the project's own
// project_lead; otherwise CATEGORY_PERMISSION_MATRIX for the user's category.
// CategoryActionGuard ORs this with per-project grants
// (ProjectAuthorizationService), so it never narrows an explicit grant.
// Subcontractor project members are decided by SubcontractorRfiAccessGuard.
@Injectable()
export class OrgCategoryPermissionService {
  constructor(private readonly db: DatabaseService) {}

  async canPerformAction(
    user: { companyId: string; companyRole: CompanyRole; id: string },
    projectId: string | undefined,
    orgModule: OrgModule,
    action: OrgAction,
  ): Promise<boolean> {
    if (user.companyRole === 'super_admin') return true;
    if (user.companyRole === 'engineering_manager') return true;
    // Documents Hub and floor plans ('drawings'), RFIs, and Reality Capture ('bim').
    // Draftsmen and BIM modelers never approve (owner, 2 Jan 2027), except as the project's Project Lead below.
    const draftingApprove = action === 'approve' && isDraftingRole(user.companyRole);
    if (!draftingApprove && (orgModule === 'drawings' || orgModule === 'rfis' || orgModule === 'bim') && hasFullAccessByRole(user.companyRole)) return true;

    if (projectId) {
      const [membership] = await this.db.withTenant(user.companyId, (sql) => sql`
        SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${user.id}
      `);
      if (membership?.role === 'project_lead') return true;
      // Deferred to SubcontractorRfiAccessGuard, later in the chain: true here
      // means "not blocked by this guard", not a grant.
      if (membership?.role === 'subcontractor') return true;
    }

    if (draftingApprove) return false;
    return categoryCan(getOrgCategory(user.companyRole), orgModule, action);
  }
}
