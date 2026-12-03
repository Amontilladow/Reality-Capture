import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ProjectIdFormatGuard } from './project-id-format.guard';
import { ProjectAccessGuard } from './project-access.guard';
import { ProjectAccessService } from '../authorization/project-access.service';
import type { DatabaseService } from '../../database/database.service';

const GOOD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ctx = (routePath: string, params: Record<string, string>, isPublic = false): ExecutionContext => ({
  switchToHttp: () => ({ getRequest: () => ({ route: { path: routePath }, params, user: { id: 'u1', companyId: 'c1', companyRole: 'civil_engineer' }, method: 'GET' }) }),
  getHandler: () => ({}), getClass: () => ({}),
  __public: isPublic,
} as unknown as ExecutionContext);
const reflector = (isPublic = false) => ({ getAllAndOverride: jest.fn(() => isPublic) }) as unknown as Reflector;

describe('ProjectIdFormatGuard (Phase 2, central UUID validation)', () => {
  it.each([
    ['/api/v1/projects/:projectId/issues', { projectId: 'not-a-uuid' }],
    ['/api/v1/projects/:id', { id: '123' }],
    ['/api/v1/audit/project/:projectId', { projectId: "1'; DROP TABLE x;--" }],
    ['/api/v1/projects/:projectId/issues', { projectId: '' }],
  ])('rejects a malformed project id on %s with 400 INVALID_PROJECT_ID', (path, params) => {
    const g = new ProjectIdFormatGuard(reflector());
    try { g.canActivate(ctx(path, params as Record<string, string>)); throw new Error('should have thrown'); }
    catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect(((e as BadRequestException).getResponse() as { code: string }).code).toBe('INVALID_PROJECT_ID');
    }
  });

  it('accepts a well-formed project id', () => {
    expect(new ProjectIdFormatGuard(reflector()).canActivate(ctx('/api/v1/projects/:projectId/issues', { projectId: GOOD }))).toBe(true);
    expect(new ProjectIdFormatGuard(reflector()).canActivate(ctx('/api/v1/projects/:id', { id: GOOD.toUpperCase() }))).toBe(true);
  });

  it('ignores routes that are not project-scoped and public routes', () => {
    expect(new ProjectIdFormatGuard(reflector()).canActivate(ctx('/api/v1/users/:id', { id: 'x' }))).toBe(true);
    expect(new ProjectIdFormatGuard(reflector()).canActivate(ctx('/api/v1/public/documents/:token', { token: 'x' }))).toBe(true);
    expect(new ProjectIdFormatGuard(reflector(true)).canActivate(ctx('/api/v1/projects/:projectId/x', { projectId: 'bad' }))).toBe(true);
  });
});

describe('ProjectAccessGuard now also covers the singular audit route', () => {
  function accessGuard(links: { member?: string[] }) {
    const sql = jest.fn(async (_s: TemplateStringsArray, ...v: unknown[]) => [{ isMember: (links.member ?? []).includes(v[0] as string), hasGrant: false }]);
    const db = { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => Promise<unknown>) => fn(sql)) } as unknown as DatabaseService;
    const config = { get: (k: string) => (k === 'app.projectAccessMode' ? 'enforce' : '') } as unknown as ConfigService;
    return new ProjectAccessGuard(new ProjectAccessService(db, config), reflector());
  }
  it('denies a non-member on GET /audit/project/:projectId in enforce mode', async () => {
    await expect(accessGuard({}).canActivate(ctx('/api/v1/audit/project/:projectId', { projectId: GOOD }))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('allows a member', async () => {
    await expect(accessGuard({ member: [GOOD] }).canActivate(ctx('/api/v1/audit/project/:projectId', { projectId: GOOD }))).resolves.toBe(true);
  });
});
