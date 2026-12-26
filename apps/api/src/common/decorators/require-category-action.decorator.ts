import { SetMetadata } from '@nestjs/common';
import type { OrgModule, OrgAction, ProjectPermission } from '@engineeringos/types';

export const CATEGORY_ACTION_KEY = 'categoryAction';

export interface CategoryActionSpec {
  module: OrgModule;
  action: OrgAction;
  // Discretionary ProjectPermission grant(s) that ALSO satisfy this route
  // (OR, not AND, with the category check), so admin-granted exceptions keep
  // working. Name the permission(s) a @RequireProjectPermission(...) on the
  // same route would, so switching decorators never narrows access.
  //
  // It does widen access: swapping @RequireProjectPermission(P) for
  // @RequireCategoryAction(m, a, P) also lets through engineering_manager
  // (always), every role whose category holds action a on module m, and
  // the project's subcontractor members (left to SubcontractorRfiAccessGuard).
  // So converting a route changes who may use it, and needs the owner's
  // say-so per route; see docs/ROLE_PERMISSION_MATRIX.md section 6 for the
  // routes still on the old decorator and why.
  fallbackPermissions?: ProjectPermission[];
}

// Gates a route on CategoryActionGuard; see that guard and
// OrgCategoryPermissionService for exactly what satisfies it (super_admin,
// the project's own project_lead, engineering_manager always, the caller's
// organizational category per CATEGORY_PERMISSION_MATRIX, OR any of
// fallbackPermissions via the pre-existing project_permission_grants system).
// Route must have either a :projectId or :id param naming the target
// project, same convention as @RequireProjectPermission.
export const RequireCategoryAction = (
  orgModule: OrgModule,
  action: OrgAction,
  ...fallbackPermissions: ProjectPermission[]
) => SetMetadata(CATEGORY_ACTION_KEY, { module: orgModule, action, fallbackPermissions } satisfies CategoryActionSpec);
