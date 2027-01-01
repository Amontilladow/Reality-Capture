import { SetMetadata } from '@nestjs/common';
import type { CompanyRole, ProjectPermission } from '@engineeringos/types';

export const PROJECT_PERMISSION_KEY = 'projectPermission';

// Gates a route on ProjectPermissionGuard; see that file for exactly what
// bypasses it (super_admin, the project's own project_lead) versus what
// requires a row in project_permission_grants (everyone else, chiefly a
// company_admin the grant is meant to extend). Route must have either a
// :projectId or :id param naming the target project; every controller
// this is applied to is nested under projects/:projectId/... except
// projects.controller.ts itself, whose member routes use :id directly.
//
// Accepts one or more permissions: a route passing more than one is
// satisfied by ANY of them (OR, not AND), e.g.
// @RequireProjectPermission('manage_rfis', 'approve_rfis') lets either the
// broad manage_rfis grant or the narrower approve_rfis grant through.
export const RequireProjectPermission = (...permissions: ProjectPermission[]) =>
  SetMetadata(PROJECT_PERMISSION_KEY, permissions);

export const PROJECT_PERMISSION_ROLES_KEY = 'projectPermissionRoles';

/** Company titles that pass this route's permission check without a grant. Project membership is still required. */
export const AlsoAllowCompanyRoles = (roles: readonly CompanyRole[]) => SetMetadata(PROJECT_PERMISSION_ROLES_KEY, roles);
