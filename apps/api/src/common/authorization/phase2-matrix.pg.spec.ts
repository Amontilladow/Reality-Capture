/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles and loosely typed HTTP/DB rows */
import { Body, Controller, Get, INestApplication, Logger, Module, Param, Post, Query, Req, ValidationPipe } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { APP_FILTER, APP_GUARD, Reflector } from '@nestjs/core';
import { globalGuardsSubset } from '../../global-guards';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import type { AddressInfo } from 'net';
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import Redis from 'ioredis';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { DatabaseService } from '../../database/database.service';
import { GlobalExceptionFilter } from '../filters/global-exception.filter';
import { ProjectAccessService } from './project-access.service';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectIdFormatGuard } from '../guards/project-id-format.guard';
import { SessionFreshnessGuard } from '../../modules/auth/session-freshness.guard';
import { RolesGuard } from '../guards/roles.guard';
import { ApiKeyAuthGuard } from '../guards/api-key-auth.guard';
import { Roles, ROLES_KEY } from '../decorators/roles.decorator';
import { AllProjectsRoleGuard } from '../guards/all-projects-role.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SessionInvalidationService } from '../../modules/auth/session-invalidation.service';
import { SessionRevocationService } from '../../modules/auth/session-revocation.service';
import { SubscriptionService } from '../../modules/subscription/subscription.service';
import { AuthService } from '../../modules/auth/auth.service';
import { StorageService } from '../../modules/storage/storage.service';
import { UsersService } from '../../modules/users/users.service';
import { ProjectsService } from '../../modules/projects/projects.service';
import { ChatService } from '../../modules/chat/chat.service';
import { ChatGateway } from '../../modules/chat/chat.gateway';
import { ApiKeysService } from '../../modules/api-keys/api-keys.service';
import { ApiKeysController } from '../../modules/api-keys/api-keys.controller';
import { CreateApiKeyDto } from '../../modules/api-keys/dto/create-api-key.dto';
import { PublicApiController } from '../../modules/public-api/public-api.controller';
import { PublicApiService } from '../../modules/public-api/public-api.service';
import { ApiKeyScopeService } from '../../modules/public-api/api-key-scope.service';
import { AuditController } from '../../modules/audit/audit.controller';
import { emailNotAccepted } from '../../test-utils/email-stub';

// ════════════════════════════════════════════════════════════════════════════════════════════
// Phase 2 verification: real Express HTTP + real guards + real services + real Postgres (RLS as
// the app_user role) + real Redis + real socket.io.
//
// SAFETY. Runs only when AUTHZ_PG_URL (RLS-subject app role) and AUTHZ_PG_ADMIN_URL (superuser, used
// ONLY to reset the synthetic fixture) are set, and both must point at localhost and at a database whose
// name contains "scratch" or "test". Anything else throws. The suite TRUNCATEs `companies CASCADE`
// before every test, so it must never be pointed at a real database. Redis is a throw-away
// redis-server spawned by the suite on a private port. All data comes from
// apps/api/test/fixtures/authz-matrix-seed.sql (synthetic).
// Without the variables the whole suite is skipped (it needs a disposable Postgres and redis-server).
// ════════════════════════════════════════════════════════════════════════════════════════════

const APP_URL = process.env.AUTHZ_PG_URL;
const ADMIN_URL = process.env.AUTHZ_PG_ADMIN_URL;
const REDIS_PORT = Number(process.env.AUTHZ_REDIS_PORT ?? 6391);
const enabled = Boolean(APP_URL && ADMIN_URL);
const suite = enabled ? describe : describe.skip;

function assertDisposable(u: string, label: string) {
  const x = new URL(u);
  if (!['localhost', '127.0.0.1'].includes(x.hostname) || !/scratch|test/i.test(x.pathname)) {
    throw new Error(`${label} must point at a local database whose name contains "scratch" or "test". Refusing to run.`);
  }
}

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const U = (n: string) => `a0000000-0000-4000-8000-0000000000${n}`;
const UB = 'b0000000-0000-4000-8000-000000000006';
const P = {
  A1: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  A2: 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  A3: 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3',
  B1: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
  ABSENT: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
};
type K = keyof typeof P;
const USERS: Record<string, { id: string; companyId: string; role: string }> = {
  super_admin: { id: U('01'), companyId: A, role: 'super_admin' },
  chairman: { id: U('02'), companyId: A, role: 'chairman' },
  general_manager: { id: U('03'), companyId: A, role: 'general_manager' },
  engineering_manager: { id: U('04'), companyId: A, role: 'engineering_manager' },
  operations_manager: { id: U('05'), companyId: A, role: 'operations_manager' },
  company_admin: { id: U('06'), companyId: A, role: 'company_admin' },
  project_manager: { id: U('07'), companyId: A, role: 'project_manager' },
  project_member: { id: U('08'), companyId: A, role: 'civil_engineer' },
  employee_with_grant: { id: U('09'), companyId: A, role: 'civil_engineer' },
  technical_director: { id: U('0a'), companyId: A, role: 'technical_director' },
  project_director: { id: U('0b'), companyId: A, role: 'project_director' },
  bim_manager: { id: U('0c'), companyId: A, role: 'bim_manager' },
  company_admin_B: { id: UB, companyId: B, role: 'company_admin' },
  super_admin_B: { id: 'b0000000-0000-4000-8000-000000000001', companyId: B, role: 'super_admin' },
};
const SIX = ['super_admin', 'chairman', 'general_manager', 'engineering_manager', 'operations_manager', 'company_admin'];
const NOT_APPROVED = ['technical_director', 'project_director', 'bim_manager'];
const now = () => Math.floor(Date.now() / 1000);
const STALE = () => now() - 60;   // a token issued a minute ago
const FRESH = () => now() + 5;    // a token issued after any invalidation done during the test

// ── test doubles / probes ────────────────────────────────────────────────────────────────────
let db: DatabaseService;
const cfg: Record<string, unknown> = {};
const events: Array<[string, string, string?]> = [];

// Stands in for JwtAuthGuard only: builds request.user from headers (token claims) and applies the
// same deny-list check JwtStrategy.validate() applies. Everything after it is the real guard chain.
class FakeJwtAuthGuard {
  constructor(private readonly reflector: Reflector, private readonly revocation: SessionRevocationService) {}
  async canActivate(ctx: any) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const key = req.headers['x-test-user'] as string;
    const u = USERS[key];
    if (!u) { const { UnauthorizedException } = await import('@nestjs/common'); throw new UnauthorizedException(); }
    if (await this.revocation.isDenied(u.id)) { const { UnauthorizedException } = await import('@nestjs/common'); throw new UnauthorizedException({ code: 'ACCOUNT_DEACTIVATED' }); }
    req.user = {
      id: u.id, companyId: u.companyId, email: 'x@test', firstName: 'T', lastName: 'U',
      companyRole: (req.headers['x-token-role'] as string) ?? u.role,
      issuedAt: req.headers['x-iat'] ? Number(req.headers['x-iat']) : FRESH(),
    };
    return true;
  }
}

@Controller()
class Probes {
  constructor(private readonly access: ProjectAccessService) {}

  @Get('projects/:projectId/issues')
  async issues(@Param('projectId') projectId: string, @Req() req: any) {
    const rows = await db.withTenant(req.user.companyId, (sql) => sql`SELECT title FROM issues WHERE project_id = ${projectId} AND company_id = ${req.user.companyId}`);
    return { titles: rows.map((r) => r.title as string) };
  }

  @Get('probe/ping')
  ping() { return { ok: true }; }

  @Get('probe/pm-only')
  @Roles('project_manager')
  pmOnly() { return { ok: true }; }

  @Post('probe/body')
  async body(@Req() req: any, @Body() b: any) { await this.access.assertProjectAccess(req.user, b.projectId, 'probe-body'); return { ok: true }; }

  @Get('probe/query')
  async query(@Req() req: any, @Query('projectId') projectId: string) { await this.access.assertProjectAccess(req.user, projectId, 'probe-query'); return { ok: true }; }

  @Get('probe/chat/:projectId')
  async chat(@Req() req: any, @Param('projectId') projectId: string) {
    return { allowed: await this.access.canParticipate(req.user.companyId, req.user.id, req.user.companyRole, projectId) };
  }
}

// Thin stand-in for the public-api data service: the controller, guard and scope service are real;
// reads use the same tenant-scoped query pattern as the real service, and the project listing uses
// the real ProjectsService.findAll.
class PublicApiDouble {
  constructor(private readonly projects: ProjectsService) {}
  listProjects(companyId: string, query: any, restrict?: string[] | null) { return this.projects.findAll(companyId, query, undefined, restrict); }
  async listCaptures(companyId: string, projectId: string) { return { data: [], page: 1, perPage: 20, total: 0, totalPages: 0, projectId }; }
  async listIssues(companyId: string, projectId: string) {
    const rows = await db.withTenant(companyId, (sql) => sql`SELECT title FROM issues WHERE project_id = ${projectId} AND company_id = ${companyId}`);
    return { data: rows.map((r) => r.title as string), page: 1, perPage: 20, total: rows.length, totalPages: 1 };
  }
  async getProgress(companyId: string, projectId: string) {
    const rows = await db.withTenant(companyId, (sql) => sql`SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`);
    return { found: rows.length };
  }
}

@Module({
  imports: [JwtModule.register({ secret: 'test-only-secret' })],
  controllers: [Probes, ApiKeysController, PublicApiController, AuditController],
  providers: [
    Reflector,
    ProjectAccessService, SessionInvalidationService, SessionRevocationService,
    ApiKeyScopeService, ApiKeysService, ApiKeyAuthGuard, ChatService, ChatGateway,
    { provide: ConfigService, useValue: { get: (k: string) => cfg[k] } },
    { provide: DatabaseService, useFactory: () => db },
    { provide: SubscriptionService, useValue: {} },
    { provide: AuthService, useValue: {} },
    { provide: StorageService, useValue: {} },
    { provide: ProjectsService, inject: [DatabaseService, SubscriptionService, StorageService, ProjectAccessService, SessionInvalidationService],
      useFactory: (d: DatabaseService, s: any, st: any, a: ProjectAccessService, i: SessionInvalidationService) => new ProjectsService(d, s, st, a, i) },
    { provide: UsersService, inject: [DatabaseService, SubscriptionService, AuthService, SessionRevocationService, SessionInvalidationService],
      useFactory: (d: DatabaseService, s: any, a: any, r: SessionRevocationService, i: SessionInvalidationService) => new UsersService(d, s, a, r, i, emailNotAccepted()) },
    { provide: PublicApiService, inject: [ProjectsService], useFactory: (p: ProjectsService) => new PublicApiDouble(p) },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    // The fake JWT guard stands in for JwtAuthGuard; the rest keep app.module.ts's order.
    { provide: APP_GUARD, inject: [Reflector, SessionRevocationService], useFactory: (r: Reflector, s: SessionRevocationService) => new FakeJwtAuthGuard(r, s) },
    ...globalGuardsSubset([SessionFreshnessGuard, ProjectIdFormatGuard, ProjectAccessGuard, RolesGuard])
      .map((guard) => ({ provide: APP_GUARD, useClass: guard })),
  ],
})
class TestModule {}

// ── redis lifecycle (throw-away server on a private port) ────────────────────────────────────
let redisProc: ChildProcess | undefined;
async function startRedis() {
  redisProc = spawn('redis-server', ['--port', String(REDIS_PORT), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = net.connect(REDIS_PORT, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => resolve(false));
    });
    if (ok) { await new Promise((r) => setTimeout(r, 100)); return; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('redis-server did not start');
}
async function stopRedis() {
  if (!redisProc) return;
  redisProc.kill('SIGKILL'); redisProc = undefined;
  await new Promise((r) => setTimeout(r, 300));
}

suite('Phase 2 verification matrix (real HTTP + Postgres RLS + Redis + sockets)', () => {
  let app: INestApplication; let base: string; let admin: ReturnType<typeof postgres>; let sqlApp: ReturnType<typeof postgres>;
  let users: UsersService; let projects: ProjectsService; let keys: ApiKeysService; let jwt: JwtService; let gateway: ChatGateway; let chat: ChatService;
  const seed = fs.readFileSync(path.resolve(__dirname, '../../../test/fixtures/authz-matrix-seed.sql'), 'utf8');

  const resetFixture = async () => {
    await admin.unsafe('TRUNCATE companies CASCADE');
    await admin.unsafe(seed);
  };

  beforeAll(async () => {
    assertDisposable(APP_URL!, 'AUTHZ_PG_URL'); assertDisposable(ADMIN_URL!, 'AUTHZ_PG_ADMIN_URL');
    await startRedis();
    Object.assign(cfg, {
      'app.projectAccessMode': 'enforce', 'app.projectAccessExtraRoles': '', 'app.sessionFreshnessDbCheck': 'privileged',
      'app.apiKeyProjectScopeMode': 'log', 'jwt.accessSecret': 'test-only-secret', 'redis.host': '127.0.0.1', 'redis.port': REDIS_PORT, 'jwt.accessExpiresIn': '15m',
    });
    admin = postgres(ADMIN_URL!, { max: 2 });
    sqlApp = postgres(APP_URL!, { max: 6, transform: postgres.camel, types: { bigint: int8AsNumber } });
    db = new DatabaseService(sqlApp as any);
    const mod = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useWebSocketAdapter(new IoAdapter(app));
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    users = app.get(UsersService); projects = app.get(ProjectsService); keys = app.get(ApiKeysService);
    jwt = app.get(JwtService); gateway = app.get(ChatGateway); chat = app.get(ChatService);
    const inv = app.get(SessionInvalidationService);
    inv.onUserInvalidated((id, reason) => events.push(['user', id, reason]));
    inv.onProjectAccessRevoked((id, projectId) => events.push(['project', id, projectId]));
  }, 60_000);

  afterAll(async () => { await app?.close(); await sqlApp?.end(); await admin?.end(); await stopRedis(); }, 30_000);

  beforeEach(async () => {
    if (!redisProc) await startRedis();
    cfg['app.projectAccessMode'] = 'enforce'; cfg['app.sessionFreshnessDbCheck'] = 'privileged'; cfg['app.apiKeyProjectScopeMode'] = 'log';
    events.length = 0;
    const r = new Redis({ port: REDIS_PORT, host: '127.0.0.1' }); await r.flushall(); r.disconnect();
    await resetFixture();
    // A Redis restart plus a full TRUNCATE/reseed can pass Jest's 5 s default on a loaded CI runner;
    // a timed-out hook keeps running and its seed then collides with the next test's (duplicate key).
  }, 30_000);

  const call = async (method: string, urlPath: string, o: { user?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const headers: Record<string, string> = { ...(o.user ? { 'x-test-user': o.user } : {}), ...(o.headers ?? {}) };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}/api/v1${urlPath}`, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
    let body: any = null; try { body = await res.json(); } catch { /* empty */ }
    return { status: res.status, body, code: body?.error?.code ?? body?.code ?? body?.message?.code };
  };
  const get = (user: string, p: string, headers?: Record<string, string>) => call('GET', p, { user, headers });
  const issues = (p: string) => `/projects/${p}/issues`;
  const keyGet = (apiKey: string | undefined, p: string) => fetch(`${base}/api/v1/public-api${p}`, { headers: apiKey ? { 'x-api-key': apiKey } : {} })
    .then(async (r) => { let b: any = null; try { b = await r.json(); } catch { /* empty */ } return { status: r.status, body: b, code: b?.error?.code ?? b?.code }; });
  const newKey = (...a: Parameters<ApiKeysService['create']>) => keys.create(...a) as Promise<any>;
  const adminKeyId = async (name: string) => (await admin`SELECT id FROM api_keys WHERE name = ${name}`)[0]?.id as string;
  const addLegacyKey = async (company: string, createdBy: string, secret: string, name: string) => {
    const { createHash } = await import('crypto');
    await admin`INSERT INTO api_keys (company_id, name, key_prefix, key_hash, created_by, project_access)
                VALUES (${company}, ${name}, 'rc_live_legx', ${createHash('sha256').update(secret).digest('hex')}, ${createdBy}, 'legacy_all')`;
    return secret;
  };

  // ═══ 1. ROLE / PERMISSION MATRIX (project routes, enforce mode) ═══════════════════════════════
  describe('1. role and permission matrix', () => {
    describe.each(SIX)('approved all-projects role: %s', (user) => {
      it.each([['A1', 'issue-A1'], ['A2', 'issue-A2'], ['A3', 'issue-A3']] as const)('%s -> 200 with own-company data', async (k, title) => {
        const r = await get(user, issues(P[k]));
        expect(r.status).toBe(200); expect(r.body.titles).toEqual([title]);
      });
      it('project of another company -> no data (RLS + company filter)', async () => {
        const r = await get(user, issues(P.B1)); expect(r.body.titles ?? []).toEqual([]);
      });
    });

    describe.each(NOT_APPROVED)('NOT approved for all projects: %s', (user) => {
      it.each(['A1', 'A2', 'A3', 'B1'] as K[])('without membership or grant, %s -> 403 PROJECT_ACCESS_DENIED', async (k) => {
        const r = await get(user, issues(P[k])); expect(r.status).toBe(403); expect(r.code).toBe('PROJECT_ACCESS_DENIED');
      });
      it('with explicit membership on A2 -> 200 on A2 only', async () => {
        await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${P.A2}, ${USERS[user].id}, ${A}, 'site_engineer')`;
        expect((await get(user, issues(P.A2))).status).toBe(200);
        expect((await get(user, issues(P.A1))).status).toBe(403);
      });
      it('with an explicit grant on A3 -> 200 on A3 only', async () => {
        await admin`INSERT INTO project_permission_grants (project_id, user_id, company_id, permission, granted_by) VALUES (${P.A3}, ${USERS[user].id}, ${A}, 'manage_issues', ${U('01')})`;
        expect((await get(user, issues(P.A3))).status).toBe(200);
        expect((await get(user, issues(P.A2))).status).toBe(403);
      });
      it('is not in ALL_PROJECTS_ACCESS_ROLES', () => {
        expect(app.get(ProjectAccessService).hasAllProjectsAccess(USERS[user].role as CompanyRole)).toBe(false);
      });
    });

    const restricted: Array<[string, Record<K, number>]> = [
      ['project_manager', { A1: 200, A2: 403, A3: 403, B1: 403, ABSENT: 403 }],
      ['project_member', { A1: 200, A2: 403, A3: 403, B1: 403, ABSENT: 403 }],
      ['employee_with_grant', { A1: 403, A2: 403, A3: 200, B1: 403, ABSENT: 403 }],
    ];
    describe.each(restricted)('ordinary profile: %s', (user, expected) => {
      it.each(Object.entries(expected) as Array<[K, number]>)('%s -> %i', async (k, status) => {
        const r = await get(user, issues(P[k])); expect(r.status).toBe(status);
        if (status === 403) expect(r.code).toBe('PROJECT_ACCESS_DENIED');
      });
    });

    it('all-projects list is exactly the approved set (no additions without a new owner decision)', () => {
      const { ALL_PROJECTS_ACCESS_ROLES } = jest.requireActual('./project-access.service');
      expect([...ALL_PROJECTS_ACCESS_ROLES].sort()).toEqual([
        'chairman', 'civil_operations_manager', 'company_admin', 'engineering_manager', 'general_manager',
        'mep_general_manager', 'mep_operations_manager', 'operations_manager', 'super_admin',
      ]);
    });

    it('well-formed id that does not exist: ordinary -> 403, all-projects -> 200 empty', async () => {
      expect((await get('project_member', issues(P.ABSENT))).status).toBe(403);
      const r = await get('company_admin', issues(P.ABSENT)); expect(r.status).toBe(200); expect(r.body.titles).toEqual([]);
    });

    it('mode flag: log never blocks, unknown behaves as enforce, enforce blocks', async () => {
      cfg['app.projectAccessMode'] = 'log'; expect((await get('project_member', issues(P.A2))).status).toBe(200);
      cfg['app.projectAccessMode'] = 'bogus'; expect((await get('project_member', issues(P.A2))).status).toBe(403);
      cfg['app.projectAccessMode'] = 'off'; expect((await get('project_member', issues(P.A2))).status).toBe(200);
      cfg['app.projectAccessMode'] = 'enforce'; expect((await get('project_member', issues(P.A2))).status).toBe(403);
    });
  });

  // ═══ 2. PROJECT CHAT ═══════════════════════════════════════════════════════════════════════════
  describe('2. project chat policy (ChatService.canAccessChannel + canParticipate, real DB)', () => {
    const canChat = (u: string, p: string) => chat.canAccessChannel(A, USERS[u].id, USERS[u].role as any, 'project', p);
    it.each(SIX)('%s may take part in every project of its own company, never another company or a missing project', async (user) => {
      for (const k of ['A1', 'A2', 'A3'] as K[]) expect(await canChat(user, P[k])).toBe(true);
      expect(await canChat(user, P.B1)).toBe(false);
      expect(await canChat(user, P.ABSENT)).toBe(false);
    });
    it.each(NOT_APPROVED)('%s needs membership or a grant', async (user) => {
      for (const k of ['A1', 'A2', 'A3'] as K[]) expect(await canChat(user, P[k])).toBe(false);
      await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${P.A2}, ${USERS[user].id}, ${A}, 'site_engineer')`;
      expect(await canChat(user, P.A2)).toBe(true);
      expect(await canChat(user, P.A1)).toBe(false);
    });
    it('ordinary profiles: project member A1 only; grant holder A3 only', async () => {
      expect([await canChat('project_member', P.A1), await canChat('project_member', P.A2)]).toEqual([true, false]);
      expect([await canChat('employee_with_grant', P.A3), await canChat('employee_with_grant', P.A1)]).toEqual([true, false]);
    });
    it('HTTP probe agrees and is independent of PROJECT_ACCESS_MODE', async () => {
      cfg['app.projectAccessMode'] = 'off';
      expect((await get('chairman', `/probe/chat/${P.A2}`)).body.allowed).toBe(true);
      expect((await get('project_director', `/probe/chat/${P.A2}`)).body.allowed).toBe(false);
    });
  });

  // ═══ 3. AUDIT ENDPOINT ═════════════════════════════════════════════════════════════════════════
  describe('2b. private conversations (real DB): participants only, no role bypass', () => {
    const dmOf = async (a: string, b: string) => (await chat.getOrCreateDmChannel(A, USERS[a].id, USERS[b].id)).id as string;
    const canDm = (u: string, ch: string) => chat.canAccessChannel(A, USERS[u].id, USERS[u].role as any, 'dm', ch);
    it('super_admin is refused a DM between two other users, over REST-equivalent service and over the socket check', async () => {
      const ch = await dmOf('company_admin', 'chairman');
      expect(await canDm('super_admin', ch)).toBe(false);
      await expect(chat.sendMessage(A, USERS.super_admin.id, 'super_admin' as any, 'dm', ch, 'x')).rejects.toMatchObject({ status: 404 });
      expect((await admin`SELECT count(*)::int AS n FROM chat_messages WHERE channel_id = ${ch}`)[0].n).toBe(0);
    });
    it.each(Object.keys(USERS).filter((u) => !['company_admin', 'chairman', 'company_admin_B'].includes(u)))('%s (not a participant) is refused', async (u) => {
      expect(await canDm(u, await dmOf('company_admin', 'chairman'))).toBe(false);
    });
    it('both participants are admitted and a message round-trips', async () => {
      const ch = await dmOf('company_admin', 'chairman');
      expect(await canDm('company_admin', ch)).toBe(true); expect(await canDm('chairman', ch)).toBe(true);
      await chat.sendMessage(A, USERS.chairman.id, 'chairman' as any, 'dm', ch, 'hello');
      expect((await admin`SELECT count(*)::int AS n FROM chat_messages WHERE channel_id = ${ch}`)[0].n).toBe(1);
    });
    it('a company B administrator cannot see company A DM channels (RLS)', async () => {
      const ch = await dmOf('company_admin', 'chairman');
      expect(await chat.canAccessChannel(B, USERS.company_admin_B.id, 'company_admin' as any, 'dm', ch)).toBe(false);
    });
  });

  describe('3. audit endpoints (real AuditController, all-projects role policy)', () => {
    const audit = (u: string, p: string) => get(u, `/audit/project/${p}`);
    const auditAll = (u: string) => get(u, '/audit');
    const ALLOWED_AUDIT = [...SIX, 'mep_general_manager', 'civil_operations_manager', 'mep_operations_manager'];
    it('the real AuditController uses AllProjectsRoleGuard and no weight-based @Roles()', () => {
      const guards = Reflect.getMetadata('__guards__', AuditController) as unknown[];
      expect(guards).toContain(AllProjectsRoleGuard);
      const proto = AuditController.prototype as any;
      for (const n of Object.getOwnPropertyNames(proto).filter((x) => x !== 'constructor')) expect(Reflect.getMetadata(ROLES_KEY, proto[n])).toBeUndefined();
    });
    it.each(SIX)('%s -> 200 on every company project', async (u) => {
      for (const k of ['A1', 'A2', 'A3'] as K[]) expect((await audit(u, P[k])).status).toBe(200);
    });
    it.each(SIX)('%s -> 200 on the company-wide list', async (u) => { expect((await auditAll(u)).status).toBe(200); });
    // Owner decision 3 Dec 2026: Chairman, General Manager and Operations Manager are authorised
    // (previously 403 INSUFFICIENT_ROLE because of the minimum-weight check).
    it.each(['chairman', 'general_manager', 'operations_manager'])('%s is authorised (was refused by weight before the owner decision)', async (u) => {
      expect((await audit(u, P.A1)).status).toBe(200);
    });
    it.each(NOT_APPROVED.concat(['project_manager', 'project_member', 'employee_with_grant']))('%s -> 403 on both routes: INSUFFICIENT_ROLE where it holds a membership, never 200', async (u) => {
      await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${P.A2}, ${USERS[u].id}, ${A}, 'site_engineer') ON CONFLICT DO NOTHING`;
      const member = await audit(u, P.A2); expect(member.status).toBe(403); expect(member.code).toBe('INSUFFICIENT_ROLE');
      const other = await audit(u, P.A1); expect(other.status).toBe(403); expect(['PROJECT_ACCESS_DENIED', 'INSUFFICIENT_ROLE']).toContain(other.code); // project guard runs first when unlinked
      const list = await auditAll(u); expect(list.status).toBe(403); expect(list.code).toBe('INSUFFICIENT_ROLE');
    });
    it('a Technical Director (weight 80) is refused: the old minimum-weight rule no longer applies', async () => {
      await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${P.A2}, ${USERS.technical_director.id}, ${A}, 'site_engineer') ON CONFLICT DO NOTHING`;
      const r = await audit('technical_director', P.A2); expect(r.status).toBe(403); expect(r.code).toBe('INSUFFICIENT_ROLE');
    });
    it.each(ALLOWED_AUDIT.slice(6))('MEP / civil variant %s is authorised through the same list', async (u) => {
      // variants are not seeded users: verify through the guard with the role claim
      const g = new AllProjectsRoleGuard(app.get(ProjectAccessService));
      expect(g.canActivate({ switchToHttp: () => ({ getRequest: () => ({ user: { companyRole: u } }) }) } as any)).toBe(true);
    });
    it('PROJECT_ACCESS_EXTRA_ROLES extends the audit list in step with project access', () => {
      const svc = new ProjectAccessService(db, { get: (k: string) => (k === 'app.projectAccessExtraRoles' ? 'technical_director' : undefined) } as any);
      expect(new AllProjectsRoleGuard(svc).canActivate({ switchToHttp: () => ({ getRequest: () => ({ user: { companyRole: 'technical_director' } }) }) } as any)).toBe(true);
    });
    it('invalid uuid -> 400 before any role or database logic', async () => {
      const r = await audit('company_admin', 'not-a-uuid'); expect(r.status).toBe(400); expect(r.code).toBe('INVALID_PROJECT_ID');
    });
    it('company admin of another company reads only its own audit rows (tenant-scoped query)', async () => {
      const marker = `probe.${Date.now()}`;
      await admin`INSERT INTO audit_log (company_id, project_id, action, resource_type, occurred_at) VALUES (${A}, ${P.A1}, ${marker}, 'issue', now())`;
      const r = await audit('company_admin_B', P.A1); expect(r.status).toBe(200); expect(r.body.data.filter((x: any) => x.action === marker)).toEqual([]);
      const own = await audit('company_admin', P.A1); expect(own.body.data.filter((x: any) => x.action === marker).length).toBe(1);
    });
    it('a demoted Company Admin (stale token) loses audit access at once', async () => {
      await admin`UPDATE users SET company_role = 'project_manager' WHERE id = ${USERS.company_admin.id}`;
      const r = await call('GET', `/audit/project/${P.A1}`, { user: 'company_admin' });
      expect(r.status).toBe(403);
    });
  });

  // ═══ 4. INVALID UUIDS and BODY / QUERY PROJECT IDS ═════════════════════════════════════════════
  describe('4. invalid UUIDs and body/query-supplied project ids', () => {
    it.each(['enforce', 'log', 'off'])('malformed project id -> 400 INVALID_PROJECT_ID in %s mode', async (m) => {
      cfg['app.projectAccessMode'] = m;
      for (const user of ['project_member', 'company_admin', 'chairman']) {
        const r = await get(user, issues('not-a-uuid')); expect(r.status).toBe(400); expect(r.code).toBe('INVALID_PROJECT_ID');
      }
    });
    it.each(['', ' ', "1' OR '1'='1", '../../etc/passwd', '00000000-0000-0000-0000-00000000000G', 'a1a1a1a1a1a14a1a8a1aa1a1a1a1a1a1'])('rejects %j', async (bad) => {
      const r = await get('company_admin', issues(encodeURIComponent(bad) || '%20')); expect([400, 404]).toContain(r.status); expect(r.status).not.toBe(500);
    });
    it('body projectId: ordinary user A1 ok, A2 denied, unknown id denied, malformed 400, omitted = nothing to check', async () => {
      const post = (projectId: unknown) => call('POST', '/probe/body', { user: 'project_member', body: { projectId } });
      expect((await post(P.A1)).status).toBe(201);
      const d = await post(P.A2); expect(d.status).toBe(403); expect(d.code).toBe('PROJECT_ACCESS_DENIED');
      expect((await post(P.ABSENT)).status).toBe(403);
      expect((await post('nope')).status).toBe(400);
      expect((await post(undefined)).status).toBe(201); // optional field: nothing supplied, nothing to check (by design)
    });
    it('query projectId: same rules', async () => {
      const q = (v: string) => call('GET', `/probe/query?projectId=${v}`, { user: 'project_member' });
      expect((await q(P.A1)).status).toBe(200); expect((await q(P.A2)).status).toBe(403); expect((await q('nope')).status).toBe(400);
    });
    it('all-projects role: own-company project ok, another company project -> 404 PROJECT_NOT_FOUND, never data', async () => {
      const q = (u: string, v: string) => call('GET', `/probe/query?projectId=${v}`, { user: u });
      for (const u of SIX) { expect((await q(u, P.A2)).status).toBe(200); const r = await q(u, P.B1); expect(r.status).toBe(404); expect(r.code).toBe('PROJECT_NOT_FOUND'); }
    });
    it.each(NOT_APPROVED)('%s cannot use body/query ids to reach unlinked projects', async (u) => {
      expect((await call('POST', '/probe/body', { user: u, body: { projectId: P.A1 } })).status).toBe(403);
    });
    it('log mode allows but never lets a malformed id through', async () => {
      cfg['app.projectAccessMode'] = 'log';
      expect((await call('POST', '/probe/body', { user: 'project_member', body: { projectId: P.A2 } })).status).toBe(201);
      expect((await call('POST', '/probe/body', { user: 'project_member', body: { projectId: 'nope' } })).status).toBe(400);
    });
  });

  // ═══ 5. CROSS-COMPANY ISOLATION (guard role, RLS independently) ════════════════════════════════
  describe('5. cross-company isolation', () => {
    it('Company B admin on company A projects: zero rows', async () => {
      for (const k of ['A1', 'A2', 'A3'] as K[]) expect((await get('company_admin_B', issues(P[k]))).body.titles ?? []).toEqual([]);
    });
    it('Company A admin on a company B project: zero rows', async () => {
      expect((await get('company_admin', issues(P.B1))).body.titles ?? []).toEqual([]);
    });
    it('Company B admin through body ids: 404, not data', async () => {
      const r = await call('POST', '/probe/body', { user: 'company_admin_B', body: { projectId: P.A1 } }); expect(r.status).toBe(404);
    });
    it('RLS alone: app_user under tenant A cannot read or write tenant B rows', async () => {
      const own = await db.withTenant(A, (sql) => sql`SELECT count(*)::int AS n FROM issues`);
      const foreign = await db.withTenant(A, (sql) => sql`SELECT count(*)::int AS n FROM issues WHERE company_id = ${B}`);
      expect(own[0].n).toBe(3); expect(foreign[0].n).toBe(0);
      await expect(db.withTenant(A, (sql) => sql`INSERT INTO api_key_projects (api_key_id, project_id, company_id) VALUES (gen_random_uuid(), ${P.B1}, ${B})`)).rejects.toThrow();
    });
    it('RLS holds with the guard switched off (PROJECT_ACCESS_MODE=off)', async () => {
      cfg['app.projectAccessMode'] = 'off';
      expect((await get('company_admin_B', issues(P.A1))).body.titles ?? []).toEqual([]);
    });
    it('company B cannot see or alter company A API keys', async () => {
      const k = await newKey(A, U('06'), 'A-key', [P.A1]);
      await expect(keys.setProjects(B, k.id as string, UB, [P.B1])).rejects.toMatchObject({ response: { code: 'API_KEY_NOT_FOUND' } });
      expect((await keys.list(B)).length).toBe(0);
    });
  });

  // ═══ 6. SESSION INVALIDATION ═══════════════════════════════════════════════════════════════════
  describe('6. session invalidation (real UsersService, ProjectsService, Redis)', () => {
    const stale = () => ({ 'x-iat': String(STALE()) });
    const fresh = () => ({ 'x-iat': String(FRESH()) });

    it('role change: old access token -> 401 TOKEN_STALE, refreshed token works', async () => {
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(200); // before the change
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      const old = await get('project_member', issues(P.A1), stale()); expect(old.status).toBe(401); expect(old.code).toBe('TOKEN_STALE');
      expect((await get('project_member', issues(P.A1), fresh())).status).toBe(200);
      expect(events).toContainEqual(['user', U('08'), 'role_changed']);
    });
    it('role change of a privileged user: the DB role replaces the token claim at once (no Redis needed)', async () => {
      await admin`UPDATE users SET company_role = 'project_manager' WHERE id = ${U('04')}`; // demoted, token still says engineering_manager
      const r = await get('engineering_manager', issues(P.A2), { 'x-token-role': 'engineering_manager', ...fresh() });
      expect(r.status).toBe(403); // now an ordinary role, not a member of A2
    });
    it('promotion is not honoured from a forged claim: token says company_admin, DB says civil_engineer', async () => {
      const r = await get('project_member', issues(P.A2), { 'x-token-role': 'company_admin', ...fresh() });
      expect(r.status).toBe(403); // claim is not all-projects privileged *and* verified; ordinary check applies via membership
    });
    it('deactivation via update(): refresh tokens revoked, access token 401, deny-list active', async () => {
      await admin`INSERT INTO refresh_tokens (user_id, company_id, token_hash, expires_at) VALUES (${U('08')}, ${A}, 'h1', now() + interval '30 days'), (${U('08')}, ${A}, 'h2', now() + interval '30 days')`;
      await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
      const open = await admin`SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = ${U('08')} AND revoked_at IS NULL`;
      expect(open[0].n).toBe(0);
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(401);
      const denied = await get('project_member', issues(P.A1), fresh()); expect(denied.status).toBe(401); expect(denied.code).toBe('ACCOUNT_DEACTIVATED');
      expect(events).toContainEqual(['user', U('08'), 'deactivated']);
    });
    it('deactivation via deactivate()', async () => {
      await users.deactivate(A, U('08'));
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(401);
      expect(events).toContainEqual(['user', U('08'), 'deactivated']);
    });
    it('deactivated privileged user with a fresh token: 401 ACCOUNT_INACTIVE even if the deny-list were empty', async () => {
      await admin`UPDATE users SET is_active = false WHERE id = ${U('06')}`; // DB only, no Redis marker at all
      const r = await get('company_admin', issues(P.A1), fresh()); expect(r.status).toBe(401); expect(r.code).toBe('ACCOUNT_INACTIVE');
    });
    it('membership removal takes effect on the next request and notifies live sockets', async () => {
      expect((await get('project_member', issues(P.A1))).status).toBe(200);
      await projects.removeMember(A, P.A1, U('08'));
      const r = await get('project_member', issues(P.A1)); expect(r.status).toBe(403);
      expect(events).toContainEqual(['project', U('08'), P.A1]);
    });
    it('permission revocation takes effect on the next request and notifies live sockets', async () => {
      expect((await get('employee_with_grant', issues(P.A3))).status).toBe(200);
      await projects.revokePermission(A, P.A3, U('09'), 'manage_issues' as any);
      expect((await get('employee_with_grant', issues(P.A3))).status).toBe(403);
      expect(events).toContainEqual(['project', U('09'), P.A3]);
    });
    it('invalidating one user does not stale anyone else', async () => {
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      expect((await get('employee_with_grant', issues(P.A3), stale())).status).toBe(200);
    });
    describe('refresh tokens (real AuthService against the database)', () => {
      const authSvc = () => new AuthService(db, jwt, app.get(ConfigService), {} as any);
      const seedRefresh = async (userId: string, raw: string) => {
        const { createHash } = await import('crypto');
        await admin`INSERT INTO refresh_tokens (user_id, company_id, token_hash, expires_at) VALUES (${userId}, ${A}, ${createHash('sha256').update(raw).digest('hex')}, now() + interval '30 days')`;
      };
      it('after a role change, refreshing yields an access token with the CURRENT role, and that token is not stale', async () => {
        await seedRefresh(U('08'), 'raw-refresh-1');
        await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
        const t = await authSvc().refresh('raw-refresh-1');
        const claims = jwt.decode(t.accessToken) as any;
        expect(claims.companyRole).toBe('civil_draftsman');
        const r = await get('project_member', issues(P.A1), { 'x-iat': String(claims.iat) });
        expect(r.status).toBe(200); // issued at/after the invalidation marker, so it is accepted
      });
      it('refresh tokens are single-use (rotation): the old one is rejected', async () => {
        await seedRefresh(U('08'), 'raw-refresh-2');
        await authSvc().refresh('raw-refresh-2');
        await expect(authSvc().refresh('raw-refresh-2')).rejects.toThrow(/Invalid or expired/);
      });
      it('deactivation through UsersService revokes refresh tokens: refresh is refused', async () => {
        await seedRefresh(U('08'), 'raw-refresh-3');
        await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
        await expect(authSvc().refresh('raw-refresh-3')).rejects.toThrow(/Invalid or expired/);
      });
      it('even an unrevoked refresh token is refused when the account was deactivated directly in the database', async () => {
        await seedRefresh(U('08'), 'raw-refresh-4');
        await admin`UPDATE users SET is_active = false WHERE id = ${U('08')}`;
        await expect(authSvc().refresh('raw-refresh-4')).rejects.toThrow(/Account deactivated/);
      });
      it('a deactivated company cannot refresh either', async () => {
        await seedRefresh(U('08'), 'raw-refresh-5');
        await admin`UPDATE companies SET is_active = false WHERE id = ${A}`;
        await expect(authSvc().refresh('raw-refresh-5')).rejects.toThrow(/Account deactivated/);
      });
    });
  });

  // ═══ 7. REDIS FAILURE AND RECOVERY ═════════════════════════════════════════════════════════════
  describe('7. Redis unavailable during invalidation and during protected requests, then recovery', () => {
    const stale = () => ({ 'x-iat': String(STALE()) });
    const timed = async <T,>(fn: () => Promise<T>) => { const t0 = Date.now(); const v = await fn(); return { v, ms: Date.now() - t0 }; };

    it('role change succeeds while Redis is down (invalidation never throws)', async () => {
      await stopRedis();
      const { ms } = await timed(() => users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any));
      console.log(`[redis-down] role change returned in ${ms} ms`);
      expect((await admin`SELECT company_role FROM users WHERE id = ${U('08')}`)[0].company_role).toBe('civil_draftsman');
      expect(events).toContainEqual(['user', U('08'), 'role_changed']); // in-process socket notification still fires
    }, 90_000);

    it('ordinary user protected request while Redis is down: fails open (documented), returns promptly enough', async () => {
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      await stopRedis();
      const { v, ms } = await timed(() => get('project_member', issues(P.A1), stale()));
      console.log(`[redis-down] ordinary protected request answered in ${ms} ms with ${v.status}`);
      expect(v.status).toBe(200); // staleness cannot be checked; same fail-open policy as the existing deny-list
    }, 90_000);

    it('privileged user while Redis is down: the database check still applies the current role', async () => {
      await stopRedis();
      await admin`UPDATE users SET company_role = 'project_manager' WHERE id = ${U('04')}`;
      const r = await get('engineering_manager', issues(P.A2), { 'x-token-role': 'engineering_manager' });
      expect(r.status).toBe(403);
    }, 90_000);

    it('deactivated privileged user while Redis is down: still refused (401 ACCOUNT_INACTIVE)', async () => {
      await stopRedis();
      await admin`UPDATE users SET is_active = false WHERE id = ${U('06')}`;
      const r = await get('company_admin', issues(P.A1)); expect(r.status).toBe(401); expect(r.code).toBe('ACCOUNT_INACTIVE');
    }, 90_000);

    it('KNOWN GAP: deactivated ordinary user with a still-valid access token is not stopped while Redis is down', async () => {
      await stopRedis();
      await admin`UPDATE users SET is_active = false WHERE id = ${U('08')}`;
      const r = await get('project_member', issues(P.A1));
      expect(r.status).toBe(200); // bounded by the 15-minute access-token lifetime; refresh tokens are revoked in the database
    }, 90_000);

    it('deactivation through UsersService while Redis is down: reports success (database commit is authoritative)', async () => {
      await stopRedis();
      let outcome = 'resolved';
      try { await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any); } catch (e) { outcome = `rejected: ${(e as Error).message}`; }
      const row = (await admin`SELECT is_active FROM users WHERE id = ${U('08')}`)[0];
      const open = (await admin`SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = ${U('08')} AND revoked_at IS NULL`)[0].n;
      console.log(`[redis-down] deactivate -> ${outcome}; is_active=${row.is_active}; open refresh tokens=${open}`);
      expect(outcome).toBe('resolved');    // owner decision 3 Dec 2026: a committed deactivation reports success
      expect(row.is_active).toBe(false);   // the database change is made first and always sticks
      expect(open).toBe(0);                // refresh tokens are revoked in the database, not Redis
    }, 90_000);

    it('recovery: after Redis returns, new invalidations take effect again without restarting the API', async () => {
      await stopRedis();
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any); // marker lost
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(200);
      await startRedis();
      await new Promise((r) => setTimeout(r, 2500)); // client reconnect backoff (max 1 s) plus margin
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_bim_modeler' } as any);
      const r = await get('project_member', issues(P.A1), stale());
      expect(r.status).toBe(401); expect(r.code).toBe('TOKEN_STALE');
    }, 90_000);

    it('KNOWN LIMITATION: a Redis restart without persistence forgets earlier markers (tokens older than the restart are no longer stale)', async () => {
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(401);
      await stopRedis(); await startRedis(); await new Promise((r) => setTimeout(r, 2500));
      expect((await get('project_member', issues(P.A1), stale())).status).toBe(200);
    }, 90_000);
  });

  // ═══ 8. SOCKETS ════════════════════════════════════════════════════════════════════════════════
  describe('8. chat sockets: disconnect on invalidation, reconnect with a fresh token', () => {
    // socket.io-client is a dependency of apps/web, not of the API; resolved from there for this test only.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { io } = require(require.resolve('socket.io-client', { paths: [path.resolve(__dirname, '../../../../web')] }));
    let port: number; const open: any[] = [];
    const token = (u: string, iat = now()) => jwt.sign({ sub: USERS[u].id, email: 'x@test', companyId: USERS[u].companyId, companyRole: USERS[u].role, firstName: 'T', lastName: 'U', iat }, { expiresIn: '15m' });
    const connect = async (tok: string) => {
      const s = io(`http://127.0.0.1:${port}/chat`, { auth: { token: tok }, transports: ['websocket'], reconnection: false, forceNew: true });
      open.push(s);
      await new Promise((r) => { s.once('connect', r); s.once('connect_error', r); s.once('disconnect', r); setTimeout(r, 1500); });
      await new Promise((r) => setTimeout(r, 400)); // let the server finish joining rooms or disconnect
      return s;
    };
    const roomsOf = async (userId: string) => {
      const sockets = await gateway.server.in(`user:${userId}`).fetchSockets();
      return sockets.flatMap((s) => [...s.rooms]).filter((r) => r.startsWith('project:')).sort();
    };
    beforeAll(async () => { port = (app.getHttpServer().address() as AddressInfo).port; });
    afterEach(() => { while (open.length) open.pop().close(); });

    it('valid token connects; ordinary user joins only member projects', async () => {
      const s = await connect(token('project_member')); expect(s.connected).toBe(true);
      expect(await roomsOf(U('08'))).toEqual([`project:${P.A1}`]);
    });
    it('approved all-projects role joins every project room of its own company and none of another', async () => {
      const s = await connect(token('chairman')); expect(s.connected).toBe(true);
      expect(await roomsOf(U('02'))).toEqual([`project:${P.A1}`, `project:${P.A2}`, `project:${P.A3}`].sort());
    });
    it.each(NOT_APPROVED)('%s joins no project room without membership', async (u) => {
      const s = await connect(token(u)); expect(s.connected).toBe(true);
      expect(await roomsOf(USERS[u].id)).toEqual([]);
    });
    it('a token issued before an invalidation is refused at connect', async () => {
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      const s = await connect(token('project_member', STALE())); expect(s.connected).toBe(false);
    });
    it('role change disconnects the live socket; reconnect with a fresh token succeeds', async () => {
      const s = await connect(token('project_member')); expect(s.connected).toBe(true);
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      await new Promise((r) => setTimeout(r, 600));
      expect(s.connected).toBe(false);
      const again = await connect(token('project_member', now() + 2)); expect(again.connected).toBe(true);
    });
    it('deactivation disconnects the socket and the user cannot reconnect, even with a new token', async () => {
      const s = await connect(token('project_member')); expect(s.connected).toBe(true);
      await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
      await new Promise((r) => setTimeout(r, 600));
      expect(s.connected).toBe(false);
      expect((await connect(token('project_member', now() + 2))).connected).toBe(false);
    });
    it('membership removal keeps the socket but removes it from the project room', async () => {
      const s = await connect(token('project_member')); expect(await roomsOf(U('08'))).toEqual([`project:${P.A1}`]);
      await projects.removeMember(A, P.A1, U('08'));
      await new Promise((r) => setTimeout(r, 300));
      expect(s.connected).toBe(true); expect(await roomsOf(U('08'))).toEqual([]);
    });
    it('Redis down: connect still works (fail open) and an admin action still disconnects the live socket', async () => {
      const s = await connect(token('project_member')); expect(s.connected).toBe(true);
      await stopRedis();
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_draftsman' } as any);
      await new Promise((r) => setTimeout(r, 600));
      expect(s.connected).toBe(false); // the in-process event does not depend on Redis
    }, 90_000);
  });

  // ═══ 9. API KEYS ═══════════════════════════════════════════════════════════════════════════════
  describe('9. API-key scopes, migration and lifecycle', () => {
    const createKey = (user: string, body: unknown) => call('POST', '/api-keys', { user, body });

    describe('creation rules', () => {
      it('DTO: projectIds is required, non-empty, UUIDs only', async () => {
        const bad = [{ name: 'k' }, { name: 'k', projectIds: [] }, { name: 'k', projectIds: ['x'] }, { name: 'k', projectIds: 'a' }, { projectIds: [P.A1] }];
        for (const b of bad) expect((await validate(plainToInstance(CreateApiKeyDto, b))).length).toBeGreaterThan(0);
        expect(await validate(plainToInstance(CreateApiKeyDto, { name: 'k', projectIds: [P.A1] }))).toHaveLength(0);
      });
      it('HTTP: missing or empty projectIds -> 400, nothing created', async () => {
        expect((await createKey('super_admin', { name: 'k' })).status).toBe(400);
        expect((await createKey('super_admin', { name: 'k', projectIds: [] })).status).toBe(400);
        expect((await createKey('super_admin', { name: 'k', projectIds: ['nope'] })).status).toBe(400);
        expect((await createKey('super_admin', { name: 'k', projectIds: [P.A1], scopes: ['x'] })).status).toBe(400);
        expect((await admin`SELECT count(*)::int AS n FROM api_keys`)[0].n).toBe(0);
      });
      it('only super_admin may create keys (API keys became super-admin only in #281)', async () => {
        expect((await createKey('project_member', { name: 'k', projectIds: [P.A1] })).status).toBe(403);
        expect((await createKey('company_admin', { name: 'k', projectIds: [P.A1] })).status).toBe(403);
        expect((await admin`SELECT count(*)::int AS n FROM api_keys`)[0].n).toBe(0);
      });
      it('valid request -> 201, secret returned once, key stored scoped with exactly those projects', async () => {
        const r = await createKey('super_admin', { name: 'k1', projectIds: [P.A1, P.A2] });
        expect(r.status).toBe(201); expect(r.body.data.apiKey).toMatch(/^rc_live_/);
        const row = (await admin`SELECT project_access FROM api_keys WHERE name = 'k1'`)[0];
        expect(row.project_access).toBe('scoped');
        const ps = (await admin`SELECT project_id FROM api_key_projects WHERE api_key_id = ${r.body.data.id} ORDER BY project_id`).map((x) => x.project_id);
        expect(ps).toEqual([P.A1, P.A2].sort());
        const listed = await call('GET', '/api-keys', { user: 'super_admin' });
        expect(JSON.stringify(listed.body)).not.toContain(r.body.data.apiKey);
        expect(listed.body.data[0].projectAccess).toBe('scoped');
      });
      it('cross-company project assignment is rejected (400 INVALID_PROJECTS) and nothing is created', async () => {
        const r = await createKey('super_admin', { name: 'x', projectIds: [P.B1] }); expect(r.status).toBe(400); expect(r.code).toBe('INVALID_PROJECTS');
        const mixed = await createKey('super_admin', { name: 'y', projectIds: [P.A1, P.B1] }); expect(mixed.status).toBe(400);
        expect((await admin`SELECT count(*)::int AS n FROM api_keys`)[0].n).toBe(0);
        expect((await admin`SELECT count(*)::int AS n FROM api_key_projects`)[0].n).toBe(0);
      });
      it('company B cannot assign company A projects either', async () => {
        expect((await createKey('super_admin_B', { name: 'z', projectIds: [P.A1] })).status).toBe(400);
      });
      it('invalid UUID in DELETE /api-keys/:id is a 400, not a database error', async () => {
        expect((await call('DELETE', '/api-keys/not-a-uuid', { user: 'super_admin' })).status).toBe(400);
      });
    });

    describe('scoped key behaviour (always enforced, whatever the legacy-mode flag says)', () => {
      let secret: string;
      beforeEach(async () => { secret = (await newKey(A, U('06'), 'scoped', [P.A1])).apiKey; });
      it.each(['off', 'log', 'enforce'])('mode=%s: allowed project 200, other own-company project 403, other company project 403', async (m) => {
        cfg['app.apiKeyProjectScopeMode'] = m;
        const ok = await keyGet(secret, `/projects/${P.A1}/issues`); expect(ok.status).toBe(200); expect(ok.body.data).toEqual(['issue-A1']);
        for (const p of [P.A2, P.A3, P.B1, P.ABSENT]) { const r = await keyGet(secret, `/projects/${p}/issues`); expect(r.status).toBe(403); expect(r.code).toBe('API_KEY_PROJECT_NOT_ALLOWED'); }
        for (const route of ['captures', 'progress']) expect((await keyGet(secret, `/projects/${P.A2}/${route}`)).status).toBe(403);
      });
      it('project listing contains only the key projects', async () => {
        const r = await keyGet(secret, '/projects'); expect(r.status).toBe(200);
        expect(r.body.data.map((p: any) => p.id)).toEqual([P.A1]);
      });
      it('malformed project id -> 400 (not 500)', async () => {
        expect((await keyGet(secret, '/projects/not-a-uuid/issues')).status).toBe(400);
      });
      it('missing or unknown key -> 401', async () => {
        expect((await keyGet(undefined, '/projects')).status).toBe(401);
        expect((await keyGet('rc_live_unknown', '/projects')).status).toBe(401);
      });
      it('a scoped key with no projects reaches nothing (never company-wide)', async () => {
        const empty = (await newKey(A, U('06'), 'empty', [])).apiKey;
        expect((await keyGet(empty, '/projects')).body.data).toEqual([]);
        expect((await keyGet(empty, `/projects/${P.A1}/issues`)).status).toBe(403);
      });
      it('a key inserted without naming project_access defaults to scoped and fails closed', async () => {
        const { createHash } = await import('crypto');
        await admin`INSERT INTO api_keys (company_id, name, key_prefix, key_hash, created_by) VALUES (${A}, 'dflt', 'rc_live_dflt', ${createHash('sha256').update('rc_live_dflt_secret').digest('hex')}, ${U('06')})`;
        expect((await admin`SELECT project_access FROM api_keys WHERE name = 'dflt'`)[0].project_access).toBe('scoped');
        expect((await keyGet('rc_live_dflt_secret', `/projects/${P.A1}/issues`)).status).toBe(403);
      });
      it('deleting a project removes it from the key scope', async () => {
        await admin`DELETE FROM api_key_projects WHERE project_id = ${P.A1}`;
        expect((await keyGet(secret, `/projects/${P.A1}/issues`)).status).toBe(403);
      });
    });

    describe('legacy company-wide keys: log and enforce modes, conversion', () => {
      let secret: string;
      beforeEach(async () => { secret = await addLegacyKey(A, U('06'), 'rc_live_legacy_A_secret', 'legacy-A'); });
      it('mode=log (default): works as before and lists only own-company projects', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'log';
        const l = await keyGet(secret, '/projects'); expect(l.status).toBe(200);
        expect(l.body.data.map((p: any) => p.id).sort()).toEqual([P.A1, P.A2, P.A3].sort());
        expect((await keyGet(secret, `/projects/${P.A2}/issues`)).body.data).toEqual(['issue-A2']);
      });
      it('mode=off: works', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'off'; expect((await keyGet(secret, `/projects/${P.A2}/issues`)).status).toBe(200);
      });
      it('mode=enforce: refused on every project-level route with API_KEY_PROJECT_SCOPE_REQUIRED', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'enforce';
        for (const p of ['/projects', `/projects/${P.A1}/issues`, `/projects/${P.A1}/captures`, `/projects/${P.A1}/progress`]) {
          const r = await keyGet(secret, p); expect(r.status).toBe(403); expect(r.code).toBe('API_KEY_PROJECT_SCOPE_REQUIRED');
        }
      });
      it('unknown mode value behaves as log', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'bogus'; expect((await keyGet(secret, `/projects/${P.A1}/issues`)).status).toBe(200);
      });
      it('company isolation holds even for a legacy key: another company project returns no data', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'log';
        const r = await keyGet(secret, `/projects/${P.B1}/issues`); expect(r.status).toBe(200); expect(r.body.data).toEqual([]);
        expect((await keyGet(secret, '/projects')).body.data.map((p: any) => p.id)).not.toContain(P.B1);
      });
      it('conversion: PUT /api-keys/:id/projects makes it scoped; the same secret keeps working but only for those projects', async () => {
        cfg['app.apiKeyProjectScopeMode'] = 'enforce';
        const id = await adminKeyId('legacy-A');
        const r = await call('PUT', `/api-keys/${id}/projects`, { user: 'super_admin', body: { projectIds: [P.A2] } });
        expect(r.status).toBe(200); expect(r.body.data.projectAccess).toBe('scoped');
        expect((await keyGet(secret, `/projects/${P.A2}/issues`)).status).toBe(200);
        expect((await keyGet(secret, `/projects/${P.A1}/issues`)).status).toBe(403);
        expect((await admin`SELECT project_access FROM api_keys WHERE id = ${id}`)[0].project_access).toBe('scoped');
      });
      it('conversion: re-assigning replaces the list (not appends)', async () => {
        const id = await adminKeyId('legacy-A');
        await call('PUT', `/api-keys/${id}/projects`, { user: 'super_admin', body: { projectIds: [P.A1, P.A2] } });
        await call('PUT', `/api-keys/${id}/projects`, { user: 'super_admin', body: { projectIds: [P.A3] } });
        expect((await admin`SELECT project_id FROM api_key_projects WHERE api_key_id = ${id}`).map((x) => x.project_id)).toEqual([P.A3]);
      });
      it('conversion rejects empty list, malformed ids and cross-company projects, leaving the key unchanged', async () => {
        const id = await adminKeyId('legacy-A');
        for (const body of [{ projectIds: [] }, { projectIds: ['x'] }, { projectIds: [P.B1] }, { projectIds: [P.A1, P.B1] }]) {
          expect((await call('PUT', `/api-keys/${id}/projects`, { user: 'super_admin', body })).status).toBe(400);
        }
        expect((await admin`SELECT project_access FROM api_keys WHERE id = ${id}`)[0].project_access).toBe('legacy_all');
        expect((await admin`SELECT count(*)::int AS n FROM api_key_projects WHERE api_key_id = ${id}`)[0].n).toBe(0);
      });
      it('conversion by another company admin or a non-admin is refused', async () => {
        const id = await adminKeyId('legacy-A');
        expect((await call('PUT', `/api-keys/${id}/projects`, { user: 'super_admin_B', body: { projectIds: [P.B1] } })).status).toBe(404);
        expect((await call('PUT', `/api-keys/${id}/projects`, { user: 'project_member', body: { projectIds: [P.A1] } })).status).toBe(403);
        expect((await call('PUT', `/api-keys/not-a-uuid/projects`, { user: 'super_admin', body: { projectIds: [P.A1] } })).status).toBe(400);
      });
      it('list shows legacy keys as legacy_all with no projects', async () => {
        const l = await call('GET', '/api-keys', { user: 'super_admin' });
        const row = l.body.data.find((k: any) => k.name === 'legacy-A'); expect(row.projectAccess).toBe('legacy_all'); expect(row.projectIds).toEqual([]);
      });
    });

    describe('revocation, expiry, deactivation', () => {
      it('revocation: key stops working at once; converting a revoked key is refused', async () => {
        const k = await newKey(A, U('06'), 'rv', [P.A1]);
        expect((await keyGet(k.apiKey, `/projects/${P.A1}/issues`)).status).toBe(200);
        expect((await call('DELETE', `/api-keys/${k.id}`, { user: 'super_admin' })).status).toBe(200);
        const r = await keyGet(k.apiKey, `/projects/${P.A1}/issues`); expect(r.status).toBe(401); expect(r.code).toBe('API_KEY_INVALID');
        expect((await call('PUT', `/api-keys/${k.id}/projects`, { user: 'super_admin', body: { projectIds: [P.A2] } })).status).toBe(404);
        expect((await call('DELETE', `/api-keys/${k.id}`, { user: 'super_admin' })).status).toBe(404);
      });
      it('revoking a legacy key works the same', async () => {
        const secret = await addLegacyKey(A, U('06'), 'rc_live_legacy_rv', 'legacy-rv');
        await call('DELETE', `/api-keys/${await adminKeyId('legacy-rv')}`, { user: 'super_admin' });
        expect((await keyGet(secret, '/projects')).status).toBe(401);
      });
      it('EXPIRY: API keys have no expiry in the data model (no expires_at column); revocation is the only end-of-life', async () => {
        const cols = (await admin`SELECT column_name FROM information_schema.columns WHERE table_name = 'api_keys'`).map((c) => c.column_name);
        expect(cols).not.toContain('expires_at');
        expect(cols).toEqual(expect.arrayContaining(['revoked_at', 'project_access']));
      });
      it('KNOWN GAP: deactivating the user who created a key does not revoke the key (keys belong to the company)', async () => {
        const k = await newKey(A, U('08'), 'by-member', [P.A1]);
        await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
        expect((await keyGet(k.apiKey, `/projects/${P.A1}/issues`)).status).toBe(200);
      });
      it('KNOWN GAP: demoting a key creator does not narrow the key', async () => {
        const k = await newKey(A, U('06'), 'by-admin', [P.A1]);
        await users.update(A, U('01'), 'super_admin', U('06'), { companyRole: 'civil_draftsman' } as any);
        expect((await keyGet(k.apiKey, `/projects/${P.A1}/issues`)).status).toBe(200);
      });
    });

    describe('migration 107 objects (applied to the disposable database)', () => {
      it('column, check constraint, default, table, RLS and grants', async () => {
        const col = (await admin`SELECT column_default, is_nullable FROM information_schema.columns WHERE table_name = 'api_keys' AND column_name = 'project_access'`)[0];
        expect(col.column_default).toContain('scoped'); expect(col.is_nullable).toBe('NO');
        await expect(admin`INSERT INTO api_keys (company_id, name, key_prefix, key_hash, created_by, project_access) VALUES (${A}, 'bad', 'p', 'h', ${U('06')}, 'whatever')`).rejects.toThrow();
        const rls = (await admin`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'api_key_projects'`)[0];
        expect(rls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
        expect((await admin`SELECT has_table_privilege('app_user', 'api_key_projects', 'INSERT') AS ok`)[0].ok).toBe(true);
      });
      it('re-running the migration file is a no-op (idempotent) and does not disturb data', async () => {
        const k = await newKey(A, U('06'), 'idem', [P.A1]);
        const single = postgres(ADMIN_URL!, { max: 1, onnotice: () => undefined }); // the migration file has its own BEGIN/COMMIT
        try { await single.unsafe(fs.readFileSync(path.resolve(__dirname, '../../database/migrations/107_api_key_project_scopes.sql'), 'utf8')); } finally { await single.end(); }
        expect((await admin`SELECT count(*)::int AS n FROM api_key_projects WHERE api_key_id = ${k.id}`)[0].n).toBe(1);
        expect((await admin`SELECT project_access FROM api_keys WHERE id = ${k.id}`)[0].project_access).toBe('scoped');
      });
    });
  });
  // ═══ 10. SESSION_FRESHNESS_DB_CHECK=all (owner decision 3 Dec 2026) ═══════════════════════════════
  // Sections 6 and 7 run in 'privileged' mode on purpose: they document the fallback behaviour and its
  // known gap. This section runs the production default ('all') against the same failure modes.
  describe('10. SESSION_FRESHNESS_DB_CHECK=all: database failure, Redis restart gap, performance', () => {
    beforeEach(() => { cfg['app.sessionFreshnessDbCheck'] = 'all'; });
    const stale = () => ({ 'x-iat': String(STALE()) });
    const restartRedis = async () => { await stopRedis(); await startRedis(); await new Promise((r) => setTimeout(r, 2500)); };
    // app_user also inherits privileges from the NOLOGIN role app_bypass_rls (migration 052), so both are revoked
    const revokeUsersRead = async () => { await admin.unsafe('REVOKE SELECT ON users FROM app_user, app_bypass_rls'); };
    const restoreUsersRead = async () => { await admin.unsafe('GRANT SELECT ON users TO app_user, app_bypass_rls'); };
    const pct = (xs: number[], q: number) => { const a = [...xs].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };

    it('default configuration (no value) resolves to mode all', () => {
      const guard = new SessionFreshnessGuard({} as any, { get: () => undefined } as any, db, app.get(ProjectAccessService), {} as any);
      expect(guard.mode).toBe('all');
    });

    it('every role gets the same status as in privileged mode on project routes (no regression for any approved profile)', async () => {
      const results: Record<string, number[]> = {};
      for (const mode of ['privileged', 'all']) {
        cfg['app.sessionFreshnessDbCheck'] = mode;
        for (const u of Object.keys(USERS)) {
          results[u] ??= [];
          for (const k of ['A1', 'A2', 'A3'] as K[]) results[u].push((await get(u, issues(P[k]))).status);
        }
      }
      for (const u of Object.keys(USERS)) expect(results[u].slice(0, 3)).toEqual(results[u].slice(3));
    });

    describe('closes the Redis-restart gap for every role', () => {
      const ALL_USERS = Object.keys(USERS).filter((u) => u !== 'company_admin_B');
      it.each(ALL_USERS)('%s: deactivated, Redis restarted (markers and deny-list lost) -> 401 ACCOUNT_INACTIVE', async (u) => {
        await users.update(A, U('01'), 'super_admin', USERS[u].id, { isActive: false } as any).catch(() => undefined);
        await admin`UPDATE users SET is_active = false WHERE id = ${USERS[u].id}`; // for the user that is the actor itself
        await restartRedis();
        const r = await get(u, issues(P.A1), stale());
        expect(r.status).toBe(401); expect(r.code).toBe('ACCOUNT_INACTIVE');
      }, 60_000);

      it('demotion between non-privileged roles with a stale elevated claim is applied from the database (Redis restarted)', async () => {
        await admin`UPDATE users SET company_role = 'project_manager' WHERE id = ${U('08')}`;
        expect((await get('project_member', '/probe/pm-only', { 'x-token-role': 'project_manager' })).status).toBe(200);
        await admin`UPDATE users SET company_role = 'civil_engineer' WHERE id = ${U('08')}`;
        await restartRedis();
        const r = await get('project_member', '/probe/pm-only', { 'x-token-role': 'project_manager', ...stale() });
        expect(r.status).toBe(403); expect(r.code).toBe('INSUFFICIENT_ROLE');
      }, 60_000);

      it('contrast: in privileged mode the same ordinary-user deactivation is NOT stopped after a Redis restart (the gap that mode all closes)', async () => {
        cfg['app.sessionFreshnessDbCheck'] = 'privileged';
        await admin`UPDATE users SET is_active = false WHERE id = ${U('08')}`;
        await restartRedis();
        expect((await get('project_member', issues(P.A1), stale())).status).toBe(200);
        cfg['app.sessionFreshnessDbCheck'] = 'all';
        expect((await get('project_member', issues(P.A1), stale())).status).toBe(401);
      }, 60_000);

      it('works with Redis completely down as well (no Redis dependency in the check)', async () => {
        await admin`UPDATE users SET is_active = false WHERE id = ${U('09')}`;
        await stopRedis();
        const r = await get('employee_with_grant', issues(P.A3));
        expect(r.status).toBe(401); expect(r.code).toBe('ACCOUNT_INACTIVE');
      }, 60_000);

      it('GAP NOT CLOSED: an ordinary user removed from a project keeps the project-access answer from the database (membership is read live), so removal is immediate', async () => {
        await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${P.A2}, ${U('08')}, ${A}, 'site_engineer') ON CONFLICT DO NOTHING`;
        expect((await get('project_member', issues(P.A2))).status).toBe(200);
        await restartRedis();
        await admin`DELETE FROM project_members WHERE project_id = ${P.A2} AND user_id = ${U('08')}`;
        const r = await get('project_member', issues(P.A2), stale()); expect(r.status).toBe(403);
      }, 60_000);
    });

    describe('database failure behaviour (fails closed)', () => {
      it.each(['project_member', 'company_admin'])('%s: the freshness lookup cannot read users -> 503 SESSION_CHECK_UNAVAILABLE, never 200', async (u) => {
        await revokeUsersRead();
        try {
          const r = await get(u, '/probe/ping');
          expect(r.status).toBe(503); expect(r.code).toBe('SESSION_CHECK_UNAVAILABLE');
        } finally { await restoreUsersRead(); }
        expect((await get(u, '/probe/ping')).status).toBe(200); // recovers on the next request, no restart
      });

      it('mode=privileged does not protect an ordinary user from the same failure (no check, request proceeds)', async () => {
        cfg['app.sessionFreshnessDbCheck'] = 'privileged';
        await revokeUsersRead();
        try { expect((await get('project_member', '/probe/ping')).status).toBe(200); }
        finally { await restoreUsersRead(); }
      });

      it('killed database connections: the next requests recover without restarting the API', async () => {
        await get('project_member', '/probe/ping');
        await admin.unsafe("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_user' AND pid <> pg_backend_pid()");
        const seen: number[] = [];
        for (let i = 0; i < 6; i++) seen.push((await get('project_member', '/probe/ping')).status);
        console.log(`[db-failure] statuses after terminating every app_user backend: ${seen.join(',')}`);
        expect(seen.slice(-3)).toEqual([200, 200, 200]);
        expect(seen.every((x) => x === 200 || x === 503 || x === 500)).toBe(true); // never an unexpected success path
      }, 30_000);

      it('a deactivated user is still refused when the database answers (no stale cache): 401, immediately', async () => {
        await admin`UPDATE users SET is_active = false WHERE id = ${U('08')}`;
        const r = await get('project_member', '/probe/ping'); expect(r.status).toBe(401); expect(r.code).toBe('ACCOUNT_INACTIVE');
      });

      it('a user of another company id in the token cannot be confirmed: refused (users row not visible under RLS)', async () => {
        const r = await call('GET', '/probe/ping', { user: 'company_admin_B' }); expect(r.status).toBe(200); // B's own row is visible to B
        await admin`UPDATE users SET company_id = ${A} WHERE id = ${UB}`; // token still says company B
        const r2 = await call('GET', '/probe/ping', { user: 'company_admin_B' });
        expect(r2.status).toBe(401); expect(r2.code).toBe('ACCOUNT_INACTIVE');
      });
    });

    describe('performance (measured locally; numbers are for comparison, not production figures)', () => {
      const run = async (mode: string, n: number) => {
        cfg['app.sessionFreshnessDbCheck'] = mode;
        for (let i = 0; i < 20; i++) await get('project_member', '/probe/ping'); // warm-up
        const t: number[] = [];
        for (let i = 0; i < n; i++) { const t0 = process.hrtime.bigint(); const r = await get('project_member', '/probe/ping'); t.push(Number(process.hrtime.bigint() - t0) / 1e6); expect(r.status).toBe(200); }
        return t;
      };
      it('sequential latency: off vs privileged vs all (300 requests each)', async () => {
        const out: Record<string, { p50: number; p95: number; p99: number }> = {};
        for (const mode of ['off', 'privileged', 'all']) { const t = await run(mode, 300); out[mode] = { p50: pct(t, 0.5), p95: pct(t, 0.95), p99: pct(t, 0.99) }; }
        console.log(`[perf] sequential ordinary-user request, ms: ${JSON.stringify(out, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))}`);
        expect(out.all.p50 - out.off.p50).toBeLessThan(25); // generous bound: one transaction on a local socket
      }, 120_000);

      it('concurrency: 200 simultaneous requests through a pool of 6 connections, all answered, none refused', async () => {
        cfg['app.sessionFreshnessDbCheck'] = 'all';
        const t0 = Date.now();
        const rs = await Promise.all(Array.from({ length: 200 }, () => get('project_member', '/probe/ping')));
        const ms = Date.now() - t0;
        const codes = rs.reduce<Record<number, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
        console.log(`[perf] 200 concurrent requests, pool=6, mode=all: ${ms} ms total, statuses ${JSON.stringify(codes)}`);
        expect(codes).toEqual({ 200: 200 });
      }, 120_000);

      it('concurrency, mode=off baseline (same 200 requests)', async () => {
        cfg['app.sessionFreshnessDbCheck'] = 'off';
        const t0 = Date.now();
        await Promise.all(Array.from({ length: 200 }, () => get('project_member', '/probe/ping')));
        console.log(`[perf] 200 concurrent requests, pool=6, mode=off: ${Date.now() - t0} ms total`);
      }, 120_000);
    });
  });
  // ═══ 11. DEACTIVATION WHEN REDIS INVALIDATION FAILS (owner decision 3 Dec 2026) ══════════════════
  describe('11. committed deactivation succeeds when Redis is unavailable', () => {
    beforeEach(() => { cfg['app.sessionFreshnessDbCheck'] = 'all'; });
    const row = async (id: string) => (await admin`SELECT is_active FROM users WHERE id = ${id}`)[0].is_active as boolean;
    const openRefresh = async (id: string) => (await admin`SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = ${id} AND revoked_at IS NULL`)[0].n as number;
    const denyKey = async (id: string) => { const r = new Redis({ port: REDIS_PORT, lazyConnect: false }); try { return await r.exists(`auth:deactivated:${id}`); } finally { r.disconnect(); } };
    const seedRefresh = async (id: string) => { await admin`INSERT INTO refresh_tokens (user_id, company_id, token_hash, expires_at) VALUES (${id}, ${A}, ${'h' + id + Date.now()}, now() + interval '7 days')`; };

    it('PATCH path (UsersService.update): resolves, is_active=false, refresh tokens revoked, old token refused, error logged with the alert tag', async () => {
      await seedRefresh(U('08'));
      const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await stopRedis();
      try {
        const r = await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
        expect(r.isActive).toBe(false);
        expect(await row(U('08'))).toBe(false); expect(await openRefresh(U('08'))).toBe(0);
        const resp = await get('project_member', issues(P.A1)); expect(resp.status).toBe(401); expect(resp.code).toBe('ACCOUNT_INACTIVE');
        expect(spy.mock.calls.some((c) => String(c[0]).includes('SECURITY_ALERT[redis-session-invalidation-failed]'))).toBe(true);
      } finally { spy.mockRestore(); }
    }, 90_000);

    it('DELETE-style path (UsersService.deactivate): resolves with the success message and is enforced from the database', async () => {
      await seedRefresh(U('09'));
      await stopRedis();
      const r = await users.deactivate(A, U('09'));
      expect(r.message).toMatch(/deactivated/i);
      expect(await row(U('09'))).toBe(false); expect(await openRefresh(U('09'))).toBe(0);
      const resp = await get('employee_with_grant', issues(P.A3)); expect(resp.status).toBe(401); expect(resp.code).toBe('ACCOUNT_INACTIVE');
    }, 90_000);

    it('idempotent: repeating the deactivation (both paths) while Redis is still down resolves again and changes nothing', async () => {
      await stopRedis();
      await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
      await users.update(A, U('01'), 'super_admin', U('08'), { isActive: false } as any);
      await users.deactivate(A, U('08')); await users.deactivate(A, U('08'));
      expect(await row(U('08'))).toBe(false);
    }, 90_000);

    it('retry after recovery: once Redis is back, repeating the deactivation writes the deny-list entry and the user stays refused', async () => {
      await stopRedis();
      await users.deactivate(A, U('08'));
      await startRedis(); await new Promise((r) => setTimeout(r, 2500));
      expect(await denyKey(U('08'))).toBe(0);                 // the first attempt could not write it
      await users.deactivate(A, U('08'));                      // admin (or automation) retries
      expect(await denyKey(U('08'))).toBe(1);
      const resp = await get('project_member', issues(P.A1)); expect(resp.status).toBe(401);
    }, 90_000);

    it('role change while Redis is down also resolves (invalidation is best-effort) and the new role applies from the database', async () => {
      await stopRedis();
      await users.update(A, U('01'), 'super_admin', U('08'), { companyRole: 'civil_engineer' } as any);
      const r = await get('project_member', '/probe/pm-only', { 'x-token-role': 'project_manager' });
      expect(r.status).toBe(403);
    }, 90_000);

    it('a database failure during deactivation is still an error (nothing was committed)', async () => {
      await admin.unsafe('REVOKE UPDATE ON users FROM app_user, app_bypass_rls');
      try { await expect(users.deactivate(A, U('08'))).rejects.toBeDefined(); }
      finally { await admin.unsafe('GRANT UPDATE ON users TO app_user, app_bypass_rls'); }
      expect(await row(U('08'))).toBe(true);
    }, 90_000);
  });
});
