import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SITE_RESTRICTED_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { SiteRoleService } from '../authorization/site-role.service';
import { projectRouteParam } from '../authorization/project-access.service';
import { isPublicRoute } from '../decorators/public.decorator';
import { WRITE_METHODS } from '../http/write-methods';
import { apiPath } from '../../config/api-prefix';

// CTO spec sections 16-21: Site Engineer / Construction Manager / Project
// Engineer have full working access ONLY to Floor Plans, Issues and
// Snagging; everywhere else is read-only (no new reads are blocked here;
// GET is always allowed, since every read route already scopes by
// companyId/projectId) and project settings/user management/billing get
// NO access at all (also enforced here, since those happen to be mutating
// routes too).
//
// Two different identities trigger this, deliberately kept separate per
// product decision:
//  - company_role IN ('construction_manager', 'project_engineer');
//    restricted on EVERY request, company-wide, cheap (already on the JWT).
//  - project_members.role = 'site_engineer' for the SPECIFIC project in the
//    route; restricted only within that project's own routes. A user who
//    holds 'site_engineer' on Project A but not on Project B is unrestricted
//    on Project B. This does NOT extend to company-wide routes with no
//    project in the URL (e.g. GET /users, /subscription): those are
//    governed by the user's company_role as before, to avoid a DB lookup on
//    every single request in the app just to rule out a narrow case. If
//    that broader reach is wanted later, extend the project-role lookup in
//    canActivate() below.
//
// This guard only ADDS restrictions: it never grants a bypass. A
// restricted user still needs whatever grant (e.g. manage_issues,
// manage_project_records) the existing ProjectPermissionGuard already
// requires for a given write; this guard's allowlist only means "don't
// block this route outright," not "skip the normal permission check."

// AMNEX (HSE) is writable here because site staff report hazards, incidents and inspections; the module then checks
// what each role may do on the project.
//
// Matches the project-nested base paths for the three full-working modules;
// see issues.controller.ts/snagging.controller.ts/drawings.controller.ts
// for the exact @Controller() paths these mirror (snag-items, not snagging).
//
// The full set applies to the 'site_engineer' PROJECT role, which is a
// separate axis from the company-role categories (see OrgCategory in
// user.types.ts).
const ALLOWED_PATH_PATTERN = apiPath(String.raw`\/projects\/[^/]+\/(issues|snag-items|drawings|amnex)(\/|$)`);

// Narrower allowlist for the company-role restriction (construction_manager/
// project_engineer, the "Construction Team" category): the category matrix
// gives that category view-only Drawings, so drawings writes are excluded;
// issues and snag-items stay writable, as the matrix allows.
const COMPANY_ROLE_ALLOWED_PATH_PATTERN = apiPath(String.raw`\/projects\/[^/]+\/(issues|snag-items|amnex)(\/|$)`);

// Correcting a drawing's register details (PATCH .../site-drawings/:id and nothing deeper). Owner decision: the
// Construction Team may do this; the controller itself still checks the caller's role.
const DRAWING_DETAILS_EDIT_PATH_PATTERN = /^\/api\/v1\/projects\/[^/]+\/site-drawings\/[^/]+\/?$/;

// Bulk PDF download (POST .../site-drawings/bulk-download): a read in practice, POST only because it carries a list
// of ids. The controller checks the caller's role.
const DRAWING_BULK_DOWNLOAD_PATH_PATTERN = /^\/api\/v1\/projects\/[^/]+\/site-drawings\/bulk-download\/?$/;

// The caller's own personal workspace (WorkspaceController: personal tasks,
// reminders, saved items, dashboard preferences). Those routes only ever
// read or write the authenticated user's own rows and touch no project
// record, so "read-only access elsewhere" doesn't apply to them; otherwise
// a site engineer couldn't even tick off their own to-do list.
const PERSONAL_PATH_PATTERN = apiPath(String.raw`\/me(\/|$)`);

// Adding a capture: the upload link, its registration, and the mobile offline queue.
const CAPTURE_ADD_PATH_PATTERN = apiPath(String.raw`(\/projects\/[^/]+\/captures(\/upload-url)?|\/captures\/sync)\/?$`);

// Raising a QA/QC record, attaching to it and answering it (owner, 31 Dec 2026: the construction team raises WIRs and
// MIRs and answers NCRs). Which record types a title may raise or answer is decided by qaqc-roles.ts; confirming and
// deleting stay refused here.
const QAQC_WRITE_PATH_PATTERN = apiPath(String.raw`\/projects\/[^/]+\/qaqc(\/[^/]+\/(attachments(\/upload-url)?|captures|respond))?\/?$`);

/** The writes a restricted user keeps. Shared with ProjectCapabilitiesService, so screens and guard agree. */
export function restrictedRoleMayWrite(companyRole: CompanyRole, method: string, path: string): boolean {
  const isCompanyRoleRestricted = SITE_RESTRICTED_COMPANY_ROLES.includes(companyRole);
  const allowedPattern = isCompanyRoleRestricted ? COMPANY_ROLE_ALLOWED_PATH_PATTERN : ALLOWED_PATH_PATTERN;
  if (allowedPattern.test(path)) return true;
  // Site engineers and project engineers add site captures (owner, 31 Dec 2026); ROLES_REFUSED keeps the
  // Construction Manager out.
  if (method === 'POST' && CAPTURE_ADD_PATH_PATTERN.test(path)) return true;
  if (isCompanyRoleRestricted && method === 'POST' && QAQC_WRITE_PATH_PATTERN.test(path)) return true;
  if (isCompanyRoleRestricted && method === 'PATCH' && DRAWING_DETAILS_EDIT_PATH_PATTERN.test(path)) return true;
  return isCompanyRoleRestricted && method === 'POST' && DRAWING_BULK_DOWNLOAD_PATH_PATTERN.test(path);
}

@Injectable()
export class SiteRoleRestrictionGuard implements CanActivate {
  constructor(
    private readonly siteRole: SiteRoleService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (isPublicRoute(this.reflector, context)) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) return true; // no authenticated user: not this guard's concern

    if (!WRITE_METHODS.has(request.method)) return true; // reads are never restricted here
    if (PERSONAL_PATH_PATTERN.test(request.path ?? request.url)) return true;

    // Resolve the project the same way ProjectAccessGuard does, so ProjectsController's own
    // projects/:id routes (PATCH :id, :id/members, ...) carry the project-level site_engineer
    // restriction too. Falls back to params.projectId for any other route that names one.
    const param = projectRouteParam(request.route?.path);
    const projectId: string | undefined = param ? request.params?.[param] : request.params?.projectId;
    const restricted = await this.siteRole.isRestricted(user, projectId);
    if (!restricted) return true;

    if (restrictedRoleMayWrite(user.companyRole, request.method, request.path ?? request.url)) return true;

    throw new ForbiddenException({
      code: 'SITE_ROLE_RESTRICTED',
      message: 'Your current RealityCapture role has full access to Floor Plans, Issues and Snagging, and read-only access elsewhere. Contact a project administrator if you need this action.',
    });
  }
}
