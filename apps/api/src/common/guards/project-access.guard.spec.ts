import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ProjectAccessGuard } from './project-access.guard';
import { ProjectAccessService, ALL_PROJECTS_ACCESS_ROLES } from '../authorization/project-access.service';
import type { DatabaseService } from '../../database/database.service';

// Synthetic ids only; no real customer data.
const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type Link = { member?: string[]; grant?: string[] };

// Fake tenant-scoped SQL: answers the membership/grant EXISTS query from a
// per-user table, keyed on the project id bound into the query.
function makeDb(links: Link) {
  const sql = jest.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    const projectId = values[0] as string;
    return [{ isMember: (links.member ?? []).includes(projectId), hasGrant: (links.grant ?? []).includes(projectId) }];
  });
  const withTenant = jest.fn(async (_companyId: string, fn: (s: unknown) => Promise<unknown>) => fn(sql));
  return { db: { withTenant } as unknown as DatabaseService, withTenant };
}

function makeGuard(opts: { links?: Link; mode?: string; extraRoles?: string; isPublic?: boolean } = {}) {
  const { db, withTenant } = makeDb(opts.links ?? {});
  const config = {
    get: (key: string) => (key === 'app.projectAccessMode' ? (opts.mode ?? 'enforce') : key === 'app.projectAccessExtraRoles' ? opts.extraRoles ?? '' : undefined),
  } as unknown as ConfigService;
  const access = new ProjectAccessService(db, config);
  const reflector = { getAllAndOverride: jest.fn(() => opts.isPublic ?? false) } as unknown as Reflector;
  return { guard: new ProjectAccessGuard(access, reflector), access, withTenant };
}

function ctx(user: unknown, routePath: string, params: Record<string, string>): ExecutionContext {
  const request = { user, route: { path: routePath }, params, method: 'GET' };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

const asUser = (role: string, id = 'user-1') => ({ id, companyId: COMPANY_A, companyRole: role });
const DOCS = '/api/v1/projects/:projectId/documents/:id';

describe('ProjectAccessGuard (hybrid project-access policy, enforce mode)', () => {
  describe('profile: Super Admin', () => {
    it('reads any project without being a member, and needs no database lookup', async () => {
      const { guard, withTenant } = makeGuard();
      await expect(guard.canActivate(ctx(asUser('super_admin'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });
  });

  describe('profile: management team (all-projects roles)', () => {
    it.each(['chairman', 'general_manager', 'mep_general_manager', 'engineering_manager', 'operations_manager', 'civil_operations_manager', 'mep_operations_manager'])(
      '%s may read a project they are not a member of',
      async (role) => {
        const { guard } = makeGuard();
        await expect(guard.canActivate(ctx(asUser(role), DOCS, { projectId: PROJECT_2, id: 'x' }))).resolves.toBe(true);
      },
    );
  });

  describe('profile: Company Admin (explicit management role, owner decision 2 Dec 2026)', () => {
    it('may read any project without being a member, and needs no database lookup', async () => {
      const { guard, withTenant } = makeGuard();
      await expect(guard.canActivate(ctx(asUser('company_admin'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      await expect(guard.canActivate(ctx(asUser('company_admin'), DOCS, { projectId: PROJECT_2, id: 'x' }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });

    it('sees every project in lists (no filter)', async () => {
      const { access } = makeGuard();
      await expect(access.accessibleProjectIds(COMPANY_A, 'u', 'company_admin')).resolves.toBeNull();
    });
  });

  describe('the all-projects list is exactly the approved management set (no other role broadened)', () => {
    it('contains only the approved roles', () => {
      expect([...ALL_PROJECTS_ACCESS_ROLES].sort()).toEqual([
        'chairman', 'civil_operations_manager', 'company_admin', 'engineering_manager', 'general_manager',
        'mep_general_manager', 'mep_operations_manager', 'operations_manager', 'super_admin',
      ]);
    });

    it.each(['project_manager', 'civil_engineer', 'client_representative', 'view_only', 'subcontractor', 'architect'])(
      '%s is NOT an all-projects role',
      (role) => { expect(ALL_PROJECTS_ACCESS_ROLES).not.toContain(role); },
    );
  });

  describe('profile: Ordinary Employee needs explicit authorization', () => {
    it('is allowed with a permission grant on that project only', async () => {
      const { guard } = makeGuard({ links: { grant: [PROJECT_1] } });
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_2, id: 'x' }))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('profile: Project Manager', () => {
    it('is allowed on a project they are a member of', async () => {
      const { guard } = makeGuard({ links: { member: [PROJECT_1] } });
      await expect(guard.canActivate(ctx(asUser('project_manager'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
    });

    it('is denied on another project (cross-project access)', async () => {
      const { guard } = makeGuard({ links: { member: [PROJECT_1] } });
      await expect(guard.canActivate(ctx(asUser('project_manager'), DOCS, { projectId: PROJECT_2, id: 'x' }))).rejects.toMatchObject({
        response: { code: 'PROJECT_ACCESS_DENIED' },
      });
    });
  });

  describe('profile: Project Member', () => {
    it('is allowed on own project and denied on a sibling project', async () => {
      const { guard } = makeGuard({ links: { member: [PROJECT_1] } });
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_2, id: 'x' }))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('covers drawing download and document preview routes alike (one guard for every project route)', async () => {
      const { guard } = makeGuard({ links: { member: [PROJECT_1] } });
      const u = asUser('civil_engineer');
      for (const route of [
        '/api/v1/projects/:projectId/drawings/:id',
        '/api/v1/projects/:projectId/site-drawings/:id/revisions',
        '/api/v1/projects/:projectId/documents/:id',
        '/api/v1/projects/:projectId/rfis/:id',
        // AI assistant (every tool is bound to this URL project) and risk routes
        '/api/v1/projects/:projectId/assistant',
        '/api/v1/projects/:projectId/assistant/stream',
        '/api/v1/projects/:projectId/risk/by-entity',
        '/api/v1/projects/:projectId/risk/:riskId/ai-explanation',
      ]) {
        await expect(guard.canActivate(ctx(u, route, { projectId: PROJECT_2, id: 'x' }))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(guard.canActivate(ctx(u, route, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      }
    });

    it('also guards ProjectsController routes that use :id as the project id', async () => {
      const { guard } = makeGuard({ links: { member: [PROJECT_1] } });
      const u = asUser('civil_engineer');
      await expect(guard.canActivate(ctx(u, '/api/v1/projects/:id', { id: PROJECT_2 }))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(ctx(u, '/api/v1/projects/:id/members', { id: PROJECT_1 }))).resolves.toBe(true);
    });
  });

  describe('profile: Ordinary Employee / external party', () => {
    it.each(['client_representative', 'client_project_director', 'subcontractor', 'view_only', 'architect'])(
      '%s with no link to the project is denied',
      async (role) => {
        const { guard } = makeGuard();
        await expect(guard.canActivate(ctx(asUser(role), DOCS, { projectId: PROJECT_1, id: 'x' }))).rejects.toBeInstanceOf(ForbiddenException);
      },
    );
  });

  describe('profile: Unauthenticated visitor', () => {
    it('is refused on a project route when no user is attached', async () => {
      const { guard } = makeGuard();
      await expect(guard.canActivate(ctx(undefined, DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(false);
    });

    it('only @Public() routes (share links, health) skip the check', async () => {
      const { guard, withTenant } = makeGuard({ isPublic: true });
      await expect(guard.canActivate(ctx(undefined, '/api/v1/public/documents/:token', { token: 't' }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });
  });

  describe('scope and rollout', () => {
    it('does not touch routes that are not project-scoped', async () => {
      const { guard, withTenant } = makeGuard();
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), '/api/v1/users/:id', { id: PROJECT_1 }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });

    it('leaves a malformed project id to the route handler instead of authorising it', async () => {
      const { guard, withTenant } = makeGuard();
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: 'not-a-uuid', id: 'x' }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });

    it('log mode records the denial but blocks nothing', async () => {
      const { guard, access } = makeGuard({ mode: 'log' });
      const spy = jest.spyOn(access, 'logDenied');
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('an unset or unknown mode falls back to enforce (the rollout finished on 21 Dec 2026; never silently off)', async () => {
      const { access } = makeGuard({ mode: 'bogus' });
      expect(access.mode).toBe('enforce');
    });

    it('off mode skips the check entirely', async () => {
      const { guard, withTenant } = makeGuard({ mode: 'off' });
      await expect(guard.canActivate(ctx(asUser('civil_engineer'), DOCS, { projectId: PROJECT_1, id: 'x' }))).resolves.toBe(true);
      expect(withTenant).not.toHaveBeenCalled();
    });
  });

  describe('list filtering (accessibleProjectIds)', () => {
    it('returns null (no filter) for the management team and super admin', async () => {
      const { access } = makeGuard();
      await expect(access.accessibleProjectIds(COMPANY_A, 'u', 'chairman')).resolves.toBeNull();
      await expect(access.accessibleProjectIds(COMPANY_A, 'u', 'super_admin')).resolves.toBeNull();
    });

    it('returns no filter outside enforce mode so the pilot is not disrupted', async () => {
      const { access } = makeGuard({ mode: 'log' });
      await expect(access.accessibleProjectIds(COMPANY_A, 'u', 'civil_engineer')).resolves.toBeNull();
    });
  });
});
