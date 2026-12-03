import { Controller, Get, INestApplication, Module, Param } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'net';
import { ProjectAccessGuard } from './project-access.guard';
import { ProjectAccessService } from '../authorization/project-access.service';
import { DatabaseService } from '../../database/database.service';

// Real HTTP round trip through Nest/Express with a global prefix, proving the guard sees the
// matched route pattern (request.route.path) and params exactly as it does in production.
// Controller and users are synthetic; no database.
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

@Controller('projects/:projectId/documents')
class FakeDocsController {
  @Get(':id') one(@Param('id') id: string) { return { id }; }
}
@Controller('users')
class FakeUsersController {
  @Get(':id') one(@Param('id') id: string) { return { id }; }
}

const MEMBERSHIPS: Record<string, string[]> = { 'user-member': [P1] };
const ROLE_OF: Record<string, string> = { 'user-member': 'civil_engineer', 'user-chairman': 'chairman', 'user-outsider': 'civil_engineer' };

@Module({
  controllers: [FakeDocsController, FakeUsersController],
  providers: [
    ProjectAccessService,
    { provide: ConfigService, useValue: { get: (k: string) => (k === 'app.projectAccessMode' ? 'enforce' : undefined) } },
    { provide: DatabaseService, useValue: {
      withTenant: async (_c: string, fn: (s: unknown) => Promise<unknown>) => fn(async (_s: TemplateStringsArray, ...v: unknown[]) => {
        // v = [projectId, userId, ...] order is irrelevant here: look the user up from the request-scoped holder
        return [{ isMember: (MEMBERSHIPS[currentUser] ?? []).includes(v[0] as string), hasGrant: false }];
      }),
    } },
    { provide: APP_GUARD, useFactory: (a: ProjectAccessService, r: Reflector) => {
      const g = new ProjectAccessGuard(a, r);
      // Stand-in for JwtAuthGuard: attach the user named in x-test-user (absent = unauthenticated).
      return { canActivate: (ctx: import('@nestjs/common').ExecutionContext) => {
        const req = ctx.switchToHttp().getRequest();
        const id = req.headers['x-test-user'];
        if (id) { req.user = { id, companyId: 'c1', companyRole: ROLE_OF[id] }; currentUser = id; }
        return g.canActivate(ctx);
      } };
    }, inject: [ProjectAccessService, Reflector] },
  ],
})
class TestModule {}

let currentUser = '';

describe('ProjectAccessGuard over real HTTP (enforce mode, /api/v1 prefix)', () => {
  let app: INestApplication; let base: string;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = mod.createNestApplication(); app.setGlobalPrefix('api/v1');
    await app.listen(0); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => { await app.close(); });
  const get = (path: string, user?: string) => fetch(`${base}${path}`, { headers: user ? { 'x-test-user': user } : {} });

  it('project member: 200 on own project', async () => { expect((await get(`/projects/${P1}/documents/d1`, 'user-member')).status).toBe(200); });
  it('project member: 403 PROJECT_ACCESS_DENIED on another project', async () => {
    const r = await get(`/projects/${P2}/documents/d1`, 'user-member');
    expect(r.status).toBe(403);
    expect(((await r.json()) as { code: string }).code).toBe('PROJECT_ACCESS_DENIED');
  });
  it('ordinary employee with no membership: 403', async () => { expect((await get(`/projects/${P1}/documents/d1`, 'user-outsider')).status).toBe(403); });
  it('management role (chairman): 200 on any project', async () => { expect((await get(`/projects/${P2}/documents/d1`, 'user-chairman')).status).toBe(200); });
  it('unauthenticated visitor: refused (no user attached)', async () => { expect((await get(`/projects/${P1}/documents/d1`)).status).toBe(403); });
  it('non-project route is untouched by the project check', async () => { expect((await get(`/users/${P2}`, 'user-outsider')).status).toBe(200); });
});
