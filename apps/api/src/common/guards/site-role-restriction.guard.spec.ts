import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SiteRoleRestrictionGuard, restrictedRoleMayWrite } from './site-role-restriction.guard';
import type { SiteRoleService } from '../authorization/site-role.service';

function makeContext(opts: { user?: unknown; method: string; path: string; params?: Record<string, string>; routePath?: string }) {
  const request = {
    user: opts.user, method: opts.method, path: opts.path, params: opts.params ?? {},
    ...(opts.routePath ? { route: { path: opts.routePath } } : {}),
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function makeGuard(isPublic: boolean | undefined, isRestricted: boolean) {
  const reflector = { getAllAndOverride: jest.fn(() => isPublic) } as unknown as Reflector;
  const siteRole = { isRestricted: jest.fn().mockResolvedValue(isRestricted) } as unknown as SiteRoleService;
  const guard = new SiteRoleRestrictionGuard(siteRole, reflector);
  return { guard, siteRole };
}

const restrictedUser = { companyId: 'company-1', companyRole: 'construction_manager', id: 'user-1' };
// A project-role-restricted user (site_engineer), with a company role NOT
// in SITE_RESTRICTED_COMPANY_ROLES; so the guard's own
// isCompanyRoleRestricted check (real, not mocked) takes the ProjectRole
// branch, keeping the full pre-sprint issues/snag-items/drawings allowlist.
const siteEngineerUser = { companyId: 'company-1', companyRole: 'project_manager', id: 'user-3' };

describe('SiteRoleRestrictionGuard', () => {
  it('always passes @Public() routes without checking restriction', async () => {
    const { guard, siteRole } = makeGuard(true, true);
    await expect(guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path: '/api/v1/users' }))).resolves.toBe(true);
    expect(siteRole.isRestricted).not.toHaveBeenCalled();
  });

  it('passes through when there is no authenticated user', async () => {
    const { guard } = makeGuard(false, true);
    await expect(guard.canActivate(makeContext({ user: undefined, method: 'POST', path: '/api/v1/users' }))).resolves.toBe(true);
  });

  it('never restricts reads (GET), even for a restricted role on a disallowed path', async () => {
    const { guard, siteRole } = makeGuard(false, true);
    await expect(guard.canActivate(makeContext({ user: restrictedUser, method: 'GET', path: '/api/v1/users' }))).resolves.toBe(true);
    expect(siteRole.isRestricted).not.toHaveBeenCalled();
  });

  it('allows a company-role-restricted user (construction_manager) through on Issues/Snagging write routes', async () => {
    const { guard } = makeGuard(false, true);
    const paths = [
      '/api/v1/projects/p1/issues',
      '/api/v1/projects/p1/issues/i1',
      '/api/v1/projects/p1/snag-items/s1',
    ];
    for (const path of paths) {
      await expect(guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path, params: { projectId: 'p1' } }))).resolves.toBe(true);
    }
  });

  // Owner's org-category RBAC sprint, Drawings conflict resolution ("new
  // matrix wins"): Construction Team (construction_manager/project_engineer
  // company roles) is narrowed to view-only on Drawings, contradicting this
  // guard's pre-sprint full-write allowlist for them specifically. The
  // site_engineer PROJECT role (a separate axis the sprint didn't touch)
  // keeps its full access; see the two tests below.
  it('blocks a company-role-restricted user (construction_manager) writing to Drawings now', async () => {
    const { guard } = makeGuard(false, true);
    await expect(
      guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path: '/api/v1/projects/p1/drawings', params: { projectId: 'p1' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('still allows a project-role-restricted user (site_engineer) through on Issues/Snagging/Drawings write routes, unchanged', async () => {
    const { guard } = makeGuard(false, true);
    const paths = [
      '/api/v1/projects/p1/issues',
      '/api/v1/projects/p1/snag-items/s1',
      '/api/v1/projects/p1/drawings',
    ];
    for (const path of paths) {
      await expect(guard.canActivate(makeContext({ user: siteEngineerUser, method: 'POST', path, params: { projectId: 'p1' } }))).resolves.toBe(true);
    }
  });

  it('blocks a restricted user writing outside Issues/Snagging/Floor Plans', async () => {
    const { guard } = makeGuard(false, true);
    await expect(
      guard.canActivate(makeContext({ user: restrictedUser, method: 'PATCH', path: '/api/v1/projects/p1', params: { projectId: 'p1' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("lets a restricted user manage their own personal workspace (/me), and nothing that merely looks like it", async () => {
    const { guard } = makeGuard(false, true);
    for (const [method, path] of [['POST', '/api/v1/me/tasks'], ['PATCH', '/api/v1/me/tasks/t1'], ['DELETE', '/api/v1/me/saved/issue/i1'], ['PATCH', '/api/v1/me/preferences']]) {
      await expect(guard.canActivate(makeContext({ user: restrictedUser, method, path }))).resolves.toBe(true);
    }
    await expect(guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path: '/api/v1/messages' }))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path: '/api/v1/projects/me/rfis', params: { projectId: 'me' } }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks a restricted user writing to RFIs (outside the three allowed modules)', async () => {
    const { guard } = makeGuard(false, true);
    await expect(
      guard.canActivate(makeContext({ user: restrictedUser, method: 'POST', path: '/api/v1/projects/p1/rfis', params: { projectId: 'p1' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('never restricts an unrestricted user, on any write path', async () => {
    const { guard } = makeGuard(false, false);
    const unrestricted = { companyId: 'company-1', companyRole: 'project_manager', id: 'user-2' };
    await expect(
      guard.canActivate(makeContext({ user: unrestricted, method: 'PATCH', path: '/api/v1/projects/p1', params: { projectId: 'p1' } })),
    ).resolves.toBe(true);
  });

  it('lets a construction_manager correct a drawing\'s details (PATCH site-drawings/:id) and nothing else on that module', async () => {
    const { guard } = makeGuard(false, true);
    const ctx = (method: string, path: string) => makeContext({ user: restrictedUser, method, path, params: { projectId: 'p1' } });
    await expect(guard.canActivate(ctx('PATCH', '/api/v1/projects/p1/site-drawings/d1'))).resolves.toBe(true);
    for (const [m, p] of [['DELETE', '/api/v1/projects/p1/site-drawings/d1'], ['POST', '/api/v1/projects/p1/site-drawings'],
      ['PATCH', '/api/v1/projects/p1/site-drawings/d1/revisions/r1/workflow-status'], ['POST', '/api/v1/projects/p1/site-drawings/bulk-delete']]) {
      await expect(guard.canActivate(ctx(m, p))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('lets a construction_manager POST the bulk PDF download, but not other POSTs on site-drawings', async () => {
    const { guard } = makeGuard(false, true);
    const ctx = (path: string) => makeContext({ user: restrictedUser, method: 'POST', path, params: { projectId: 'p1' } });
    await expect(guard.canActivate(ctx('/api/v1/projects/p1/site-drawings/bulk-download'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('/api/v1/projects/p1/site-drawings/bulk-workflow-status'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  // Security fix: ProjectsController's own routes are shaped projects/:id, not projects/:projectId. The guard
  // used to read only params.projectId, so a project-level site_engineer was never looked up (isRestricted got
  // undefined) and could PATCH the project or manage its members. It now resolves the id like ProjectAccessGuard.
  describe('project-level site_engineer on projects/:id routes', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';

    it('looks the project up from params.id and blocks the write', async () => {
      const { guard, siteRole } = makeGuard(false, true);
      for (const [method, routePath, path] of [
        ['PATCH', '/api/v1/projects/:id', `/api/v1/projects/${projectId}`],
        ['POST', '/api/v1/projects/:id/members', `/api/v1/projects/${projectId}/members`],
        ['DELETE', '/api/v1/projects/:id/members/:userId', `/api/v1/projects/${projectId}/members/u9`],
      ]) {
        await expect(
          guard.canActivate(makeContext({ user: siteEngineerUser, method, path, routePath, params: { id: projectId, userId: 'u9' } })),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(siteRole.isRestricted).toHaveBeenCalledWith(siteEngineerUser, projectId);
      expect(siteRole.isRestricted).not.toHaveBeenCalledWith(siteEngineerUser, undefined);
    });

    it('still lets the same user through on projects/:id when they are not site_engineer on that project', async () => {
      const { guard, siteRole } = makeGuard(false, false);
      await expect(
        guard.canActivate(makeContext({
          user: siteEngineerUser, method: 'PATCH', path: `/api/v1/projects/${projectId}`,
          routePath: '/api/v1/projects/:id', params: { id: projectId },
        })),
      ).resolves.toBe(true);
      expect(siteRole.isRestricted).toHaveBeenCalledWith(siteEngineerUser, projectId);
    });

    it('does not treat a non-project :id (e.g. rfis/:id) as a project id', async () => {
      const { guard, siteRole } = makeGuard(false, false);
      await guard.canActivate(makeContext({
        user: siteEngineerUser, method: 'PATCH', path: '/api/v1/rfis/r1', routePath: '/api/v1/rfis/:id', params: { id: 'r1' },
      }));
      expect(siteRole.isRestricted).toHaveBeenCalledWith(siteEngineerUser, undefined);
    });

    it('reads params.projectId on projects/:projectId routes', async () => {
      const { guard, siteRole } = makeGuard(false, false);
      await guard.canActivate(makeContext({
        user: siteEngineerUser, method: 'POST', path: `/api/v1/projects/${projectId}/rfis`,
        routePath: '/api/v1/projects/:projectId/rfis', params: { projectId },
      }));
      expect(siteRole.isRestricted).toHaveBeenCalledWith(siteEngineerUser, projectId);
    });
  });
});

describe('site captures and WIRs for restricted people', () => {
  const url = (rest: string) => `/api/v1${rest}`;

  it('lets them add a capture and nothing else on captures', () => {
    for (const role of ['project_engineer', 'civil_engineer'] as const) {
      for (const path of ['/projects/p1/captures', '/projects/p1/captures/upload-url', '/captures/sync']) {
        expect(restrictedRoleMayWrite(role, 'POST', url(path))).toBe(true);
      }
      expect(restrictedRoleMayWrite(role, 'PATCH', url('/projects/p1/captures/c1'))).toBe(false);
      expect(restrictedRoleMayWrite(role, 'POST', url('/projects/p1/captures/bulk-delete'))).toBe(false);
    }
  });

  it('lets the construction team raise a QA/QC record and attach to it, not respond, confirm or delete', () => {
    for (const path of ['qaqc', 'qaqc/q1/attachments', 'qaqc/q1/attachments/upload-url', 'qaqc/q1/captures']) {
      expect(restrictedRoleMayWrite('construction_manager', 'POST', url(`/projects/p1/${path}`))).toBe(true);
      // A site engineer by project role is not part of this.
      expect(restrictedRoleMayWrite('civil_engineer', 'POST', url(`/projects/p1/${path}`))).toBe(false);
    }
    for (const path of ['qaqc/q1/respond', 'qaqc/q1/confirm', 'qaqc/bulk-delete']) {
      expect(restrictedRoleMayWrite('construction_manager', 'POST', url(`/projects/p1/${path}`))).toBe(false);
    }
  });
});
