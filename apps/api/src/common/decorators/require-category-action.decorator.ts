import { SetMetadata } from '@nestjs/common';
import type { OrgModule, OrgAction, ProjectPermission } from '@engineeringos/types';

export const CATEGORY_ACTION_KEY = 'categoryAction';

export interface CategoryActionSpec {
  module: OrgModule;
  action: OrgAction;
  // Pre-existing discretionary ProjectPermission grant(s) that ALSO satisfy
  // this route (OR, not AND, with the category check): preserves every
  // admin-granted exception that worked before this sprint. Pass the same
  // permission(s) the route's old @RequireProjectPermission(...) named, if
  // any, so this decorator is a drop-in replacement, not a narrowing.
  //
  // It IS a widening, though: swapping @RequireProjectPermission(P) for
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
// organizational category per the owner's permission matrix, OR any of
// fallbackPermissions via the pre-existing project_permission_grants system).
// Route must have either a :projectId or :id param naming the target
// project, same convention as @RequireProjectPermission.
export const RequireCategoryAction = (
  orgModule: OrgModule,
  action: OrgAction,
  ...fallbackPermissions: ProjectPermission[]
) => SetMetadata(CATEGORY_ACTION_KEY, { module: orgModule, action, fallbackPermissions } satisfies CategoryActionSpec);
