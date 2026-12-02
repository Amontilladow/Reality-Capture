import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';

// Security remediation (Phase 1, hybrid project-access policy approved by the
// owner): reading a project's records requires EITHER an "all projects" company
// role (the management team) OR a link to that specific project (project
// membership, or an explicit permission grant on it). Being a member of the
// company is no longer enough on its own.
//
// Owner decision (2 Dec 2026): the management team is Engineering Manager,
// Operations Managers, General Managers and Chairman. super_admin always has
// access (it already bypasses every other project check in the app, and
// excluding it could lock the platform owner out). company_admin is
// deliberately NOT in this list; add it per deployment with
// PROJECT_ACCESS_EXTRA_ALL_ROLES=company_admin if admins must see every project.
export const ALL_PROJECTS_ACCESS_ROLES: readonly string[] = [
  'super_admin',
  'chairman',
  'general_manager',
  'mep_general_manager',
  'engineering_manager',
  'operations_manager',
  'civil_operations_manager',
  'mep_operations_manager',
];

export type ProjectAccessMode = 'off' | 'log' | 'enforce';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ProjectAccessService {
  private readonly logger = new Logger(ProjectAccessService.name);
  private readonly allProjectsRoles: Set<string>;

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
  ) {
    const extra = (this.config.get<string>('app.projectAccessExtraRoles') ?? '')
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
    this.allProjectsRoles = new Set([...ALL_PROJECTS_ACCESS_ROLES, ...extra]);
  }

  // off     = no project-level read check (previous behaviour)
  // log     = decisions are computed and denials are logged, nothing is blocked
  // enforce = denials are rejected with 403 PROJECT_ACCESS_DENIED
  get mode(): ProjectAccessMode {
    const mode = this.config.get<string>('app.projectAccessMode');
    return mode === 'off' || mode === 'enforce' ? mode : 'log';
  }

  hasAllProjectsAccess(companyRole: string): boolean {
    return this.allProjectsRoles.has(companyRole);
  }

  // Server-side decision for one project. Membership and grants are read with
  // the tenant context set, so row-level security still confines the lookup to
  // the caller's own company.
  async canAccessProject(companyId: string, userId: string, companyRole: string, projectId: string): Promise<boolean> {
    if (this.hasAllProjectsAccess(companyRole)) return true;
    if (!UUID_PATTERN.test(projectId)) return false;

    return this.db.withTenant(companyId, async (sql) => {
      const [row] = await sql`
        SELECT
          EXISTS (SELECT 1 FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}) AS is_member,
          EXISTS (SELECT 1 FROM project_permission_grants WHERE project_id = ${projectId} AND user_id = ${userId}) AS has_grant
      `;
      return Boolean(row?.isMember) || Boolean(row?.hasGrant);
    });
  }

  // For list/aggregate endpoints. Returns null when the caller may see every
  // project (or when enforcement is not active), otherwise the explicit list.
  async accessibleProjectIds(companyId: string, userId: string, companyRole: string): Promise<string[] | null> {
    if (this.mode !== 'enforce') return null;
    if (this.hasAllProjectsAccess(companyRole)) return null;

    return this.db.withTenant(companyId, async (sql) => {
      const rows = await sql`
        SELECT project_id FROM project_members WHERE user_id = ${userId}
        UNION
        SELECT project_id FROM project_permission_grants WHERE user_id = ${userId}
      `;
      return rows.map((r) => r.projectId as string);
    });
  }

  logDenied(userId: string, projectId: string, route: string): void {
    this.logger.warn(`Project access would be denied (mode=${this.mode}): user=${userId} project=${projectId} route=${route}`);
  }
}
