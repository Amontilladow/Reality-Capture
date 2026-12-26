import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Actor, CompanyRole } from '@engineeringos/types';
import { ConfigService } from '@nestjs/config';
import type postgres from 'postgres';
import { DatabaseService } from '../../database/database.service';

// Security remediation (Phase 1, hybrid project-access policy approved by the
// owner): reading a project's records requires EITHER an "all projects" company
// role (the management team) OR a link to that specific project (project
// membership, or an explicit permission grant on it). Being a member of the
// company is no longer enough on its own.
//
// Owner decision (2 Dec 2026, confirmed in writing): company-wide project visibility for
// Super Admin, Chairman, General Manager, Engineering Manager, Operations Manager and
// Company Admin (an explicit management role). Project Managers, project members and
// ordinary employees need project membership or an explicit permission grant. The MEP /
// civil variants of General Manager and Operations Manager are kept as the same management
// positions. Do not add any other role without a new owner decision.
export const ALL_PROJECTS_ACCESS_ROLES: readonly string[] = [
  'super_admin',
  'company_admin',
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

// Matches the project segment of every authenticated project-scoped route path (request.route.path):
//   /api/v1/projects/:projectId/...   (every module controller)
//   /api/v1/projects/:id/...          (ProjectsController's own routes)
//   /api/v1/audit/project/:projectId  (singular audit route)
export const PROJECT_ROUTE = /\/projects?\/:(projectId|id)(?:\/|$)/;

/**
 * Name of the URL param that holds the project id on a project-scoped route, or undefined when the
 * route is not project-scoped. One rule for every guard that needs the project id from the URL, so
 * ProjectsController's `projects/:id` routes are treated the same as `projects/:projectId` ones.
 */
export function projectRouteParam(routePath: string | undefined): 'projectId' | 'id' | undefined {
  const match = PROJECT_ROUTE.exec(routePath ?? '');
  return match ? (match[1] as 'projectId' | 'id') : undefined;
}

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
    // Enforce unless 'off' or 'log' is set on purpose (production has enforced since 21 Dec 2026).
    return mode === 'off' || mode === 'log' ? mode : 'enforce';
  }

  hasAllProjectsAccess(companyRole: CompanyRole): boolean {
    return this.allProjectsRoles.has(companyRole);
  }

  // Server-side decision for one project. Membership and grants are read with
  // the tenant context set, so row-level security still confines the lookup to
  // the caller's own company. The user is passed as one object (the signed-in
  // user, or the same slice of any other user) so its id and role cannot be swapped.
  async canAccessProject(user: Actor, projectId: string): Promise<boolean> {
    const { companyId, id: userId, companyRole } = user;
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

  // People who can be handed work on a project: exactly the people the project-access policy above
  // lets in. That is (a) active users with an all-projects company role, (b) members of the project,
  // and (c) users holding an explicit permission grant on it, all within the caller's own company.
  // Inactive users and invitations nobody has accepted yet are never offered. Used both to fill the
  // Assignee dropdown and to validate an assignment server-side, so the two can never disagree.
  // The one definition of "eligible", shared by the list and the single-user check below so they cannot drift.
  private eligibleCondition(sql: postgres.Sql | postgres.TransactionSql, companyId: string, projectId: string) {
    const roles = [...this.allProjectsRoles];
    return sql`
      u.company_id = ${companyId}
      AND u.is_active = true
      AND u.invitation_token IS NULL
      AND EXISTS (SELECT 1 FROM projects p WHERE p.id = ${projectId} AND p.company_id = ${companyId})
      AND (
        pm.id IS NOT NULL
        OR u.company_role::text = ANY(${roles}::text[])
        OR EXISTS (SELECT 1 FROM project_permission_grants g WHERE g.project_id = ${projectId} AND g.user_id = u.id)
      )`;
  }

  async listAssignableUsers(companyId: string, projectId: string) {
    if (!UUID_PATTERN.test(projectId)) return [];
    return this.db.withTenant(companyId, (sql) => sql`
      SELECT u.id AS user_id, u.first_name, u.last_name, u.email, u.avatar_url, u.company_role,
             COALESCE(pm.role::text, u.company_role::text) AS role
      FROM users u
      LEFT JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ${projectId}
      WHERE ${this.eligibleCondition(sql, companyId, projectId)}
      ORDER BY u.first_name, u.last_name
    `);
  }

  async isAssignableUser(companyId: string, projectId: string, userId: string): Promise<boolean> {
    if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(userId)) return false;
    const rows = await this.db.withTenant(companyId, (sql) => sql`
      SELECT 1
      FROM users u
      LEFT JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ${projectId}
      WHERE u.id = ${userId} AND ${this.eligibleCondition(sql, companyId, projectId)}
      LIMIT 1
    `);
    return rows.length > 0;
  }

  // For list/aggregate endpoints. Returns null when the caller may see every
  // project (or when enforcement is not active), otherwise the explicit list.
  async accessibleProjectIds(companyId: string, userId: string, companyRole: CompanyRole): Promise<string[] | null> {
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

  // For project ids that arrive OUTSIDE a /projects/:projectId route (query strings and
  // request bodies such as /me?projectId=, POST /messages, workforce attribution), where
  // ProjectAccessGuard cannot see them. Same policy and same off/log/enforce rollout as the guard,
  // plus two things the guard does not do: a malformed id is a 400, and an all-projects role is
  // confirmed to be asking about a project of its OWN company (404 otherwise), so a foreign
  // project id can never be attached to a record.
  async assertProjectAccess(
    user: { id: string; companyId: string; companyRole: CompanyRole },
    projectId: string | null | undefined,
    label: string,
  ): Promise<void> {
    if (!projectId) return;
    if (!UUID_PATTERN.test(projectId)) {
      throw new BadRequestException({ code: 'INVALID_PROJECT_ID', message: 'The project id is not a valid UUID.' });
    }
    if (this.mode === 'off') return;

    if (this.hasAllProjectsAccess(user.companyRole)) {
      if (!(await this.projectExists(user.companyId, projectId))) {
        throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      return;
    }
    if (await this.canAccessProject(user, projectId)) return;

    if (this.mode === 'log') {
      this.logDenied(user.id, projectId, label);
      return;
    }
    throw new ForbiddenException({ code: 'PROJECT_ACCESS_DENIED', message: 'You are not a member of this project.' });
  }

  // Project chat and project email: the approved all-projects roles take part in every
  // project of their own company; everyone else needs membership or an explicit grant. Not tied to
  // PROJECT_ACCESS_MODE: these channels were already strict, and this only widens access for the
  // approved management roles.
  async canParticipate(companyId: string, userId: string, companyRole: CompanyRole, projectId: string): Promise<boolean> {
    if (!UUID_PATTERN.test(projectId)) return false;
    if (this.hasAllProjectsAccess(companyRole)) return this.projectExists(companyId, projectId);
    return this.canAccessProject({ companyId, id: userId, companyRole }, projectId);
  }

  async projectExists(companyId: string, projectId: string): Promise<boolean> {
    if (!UUID_PATTERN.test(projectId)) return false;
    return this.db.withTenant(companyId, async (sql) => {
      const [row] = await sql`SELECT 1 AS ok FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`;
      return Boolean(row);
    });
  }

  // Every project of the company (all-projects roles joining chat rooms).
  async allProjectIds(companyId: string): Promise<string[]> {
    return this.db.withTenant(companyId, async (sql) => {
      const rows = await sql`SELECT id FROM projects WHERE company_id = ${companyId}`;
      return rows.map((r) => r.id as string);
    });
  }

  logDenied(userId: string, projectId: string, route: string): void {
    this.logger.warn(`Project access would be denied (mode=${this.mode}): user=${userId} project=${projectId} route=${route}`);
  }
}
