import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';

const setMock = jest.fn();
const getMock = jest.fn();
jest.mock('ioredis', () => jest.fn().mockImplementation(() => ({ set: setMock, get: getMock, on: jest.fn(), disconnect: jest.fn() })));

import { SessionInvalidationService } from './session-invalidation.service';
import { SessionFreshnessGuard } from './session-freshness.guard';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { UsersService } from '../users/users.service';
import { ProjectsService } from '../projects/projects.service';
import { ChatGateway } from '../chat/chat.gateway';
import type { DatabaseService } from '../../database/database.service';
import { emailNotAccepted } from '../../test-utils/email-stub';

const cfg = (extra: Record<string, unknown> = {}) => ({
  get: jest.fn((k: string) => ({ 'jwt.accessExpiresIn': '15m', 'redis.host': 'h', 'redis.port': 6379, 'app.projectAccessMode': 'enforce', ...extra })[k]),
}) as unknown as ConfigService;
const nowSec = () => Math.floor(Date.now() / 1000);

describe('SessionInvalidationService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('records the invalidation time with a TTL of the access-token life plus 60s, and notifies listeners', async () => {
    const svc = new SessionInvalidationService(cfg());
    const seen: string[] = [];
    svc.onUserInvalidated((id, reason) => seen.push(`${id}:${reason}`));
    await svc.invalidateUserSessions('u1', 'role_changed');
    expect(setMock).toHaveBeenCalledWith('auth:invalidate-before:u1', expect.stringMatching(/^\d+$/), 'PX', 15 * 60_000 + 60_000);
    expect(seen).toEqual(['u1:role_changed']);
  });

  it('a token issued before the invalidation is stale; one issued at or after it is not', async () => {
    const svc = new SessionInvalidationService(cfg());
    getMock.mockResolvedValue('1000');
    await expect(svc.isStale('u1', 999)).resolves.toBe(true);
    await expect(svc.isStale('u1', 1000)).resolves.toBe(false);
    await expect(svc.isStale('u1', 1001)).resolves.toBe(false);
  });

  it('no key means not stale; a missing iat is never flagged', async () => {
    const svc = new SessionInvalidationService(cfg());
    getMock.mockResolvedValue(null);
    await expect(svc.isStale('u1', 5)).resolves.toBe(false);
    await expect(svc.isStale('u1', undefined)).resolves.toBe(false);
  });

  it('Redis failure: staleness check fails open and invalidate never throws (role change must not fail)', async () => {
    const svc = new SessionInvalidationService(cfg());
    getMock.mockRejectedValue(new Error('redis down'));
    setMock.mockRejectedValue(new Error('redis down'));
    await expect(svc.isStale('u1', 1)).resolves.toBe(false);
    await expect(svc.invalidateUserSessions('u1', 'deactivated')).resolves.toBeUndefined();
  });
});

describe('SessionFreshnessGuard', () => {
  beforeEach(() => jest.clearAllMocks());
  const ctx = (user: Record<string, unknown> | undefined, isPublic = false) => {
    const request = { user };
    return { request, context: { switchToHttp: () => ({ getRequest: () => request }), getHandler: () => ({}), getClass: () => ({}), __p: isPublic } as unknown as ExecutionContext };
  };
  function make(opts: { stale?: boolean; row?: { companyRole: string; isActive: boolean } | null; mode?: string; redisDown?: boolean } = {}) {
    const withTenant = jest.fn(async () => (opts.row === null ? [] : [opts.row ?? { companyRole: 'company_admin', isActive: true }]));
    const db = { query: withTenant } as unknown as DatabaseService; // single-statement lookup (db.query)
    const config = cfg({ 'app.sessionFreshnessDbCheck': opts.mode });
    const access = new ProjectAccessService(db, config);
    const invalidation = { isStale: jest.fn().mockResolvedValue(opts.redisDown ? false : (opts.stale ?? false)) } as unknown as SessionInvalidationService;
    const reflector = { getAllAndOverride: jest.fn(() => false) } as unknown as Reflector;
    return { guard: new SessionFreshnessGuard(reflector, config, db, access, invalidation), withTenant, invalidation };
  }
  const caToken = { id: 'u1', companyId: 'c1', companyRole: 'company_admin', issuedAt: nowSec() };

  it('rejects a stale token with 401 TOKEN_STALE', async () => {
    const { guard } = make({ stale: true });
    const { context } = ctx({ ...caToken });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ response: { code: 'TOKEN_STALE' } });
  });

  it('JWT invalidation after demotion: a Company Admin token whose DB role is now project_manager is downgraded for every later guard', async () => {
    const { guard } = make({ row: { companyRole: 'project_manager', isActive: true } });
    const { request, context } = ctx({ ...caToken });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect((request.user as { companyRole: string }).companyRole).toBe('project_manager');
  });

  it('Redis failure: stale check fails open, but a demoted privileged user is STILL downgraded from the database', async () => {
    const { guard } = make({ redisDown: true, row: { companyRole: 'project_manager', isActive: true } });
    const { request, context } = ctx({ ...caToken });
    await guard.canActivate(context);
    expect((request.user as { companyRole: string }).companyRole).toBe('project_manager');
  });

  it('User deactivation: a privileged token for an inactive or deleted user is rejected', async () => {
    for (const row of [{ companyRole: 'company_admin', isActive: false }, null]) {
      const { guard } = make({ row });
      await expect(guard.canActivate(ctx({ ...caToken }).context)).rejects.toMatchObject({ response: { code: 'ACCOUNT_INACTIVE' } });
    }
  });

  it('non-privileged roles skip the database lookup with mode=privileged, and are checked with mode=all', async () => {
    const a = make({ mode: 'privileged' });
    await a.guard.canActivate(ctx({ id: 'u2', companyId: 'c1', companyRole: 'civil_engineer', issuedAt: nowSec() }).context);
    expect(a.withTenant).not.toHaveBeenCalled();
    const b = make({ mode: 'all', row: { companyRole: 'civil_engineer', isActive: false } });
    await expect(b.guard.canActivate(ctx({ id: 'u2', companyId: 'c1', companyRole: 'civil_engineer', issuedAt: nowSec() }).context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('owner decision 3 Dec 2026: with no mode configured (or an unknown one) every role is checked', async () => {
    for (const mode of [undefined, 'bogus']) {
      const { guard, withTenant } = make({ mode: mode as string | undefined, row: { companyRole: 'civil_engineer', isActive: true } });
      await guard.canActivate(ctx({ id: 'u2', companyId: 'c1', companyRole: 'civil_engineer', issuedAt: nowSec() }).context);
      expect(withTenant).toHaveBeenCalledTimes(1);
    }
  });

  it('fails CLOSED: a database error on the freshness lookup is refused with 503 SESSION_CHECK_UNAVAILABLE', async () => {
    const { guard, withTenant } = make({});
    withTenant.mockRejectedValueOnce(new Error('connection terminated'));
    await expect(guard.canActivate(ctx({ id: 'u2', companyId: 'c1', companyRole: 'civil_engineer', issuedAt: nowSec() }).context)).rejects.toMatchObject({ status: 503, response: { code: 'SESSION_CHECK_UNAVAILABLE' } });
  });

  it('mode=off performs only the Redis staleness check', async () => {
    const { guard, withTenant } = make({ mode: 'off' });
    await guard.canActivate(ctx({ ...caToken }).context);
    expect(withTenant).not.toHaveBeenCalled();
  });
});

describe('triggers', () => {
  it('UsersService.update: a role change invalidates the target user; no change request does not', async () => {
    const invalidateUserSessions = jest.fn();
    const withTenant = jest.fn().mockResolvedValue([{ id: 't', companyRole: 'company_admin', isActive: true, preferences: {} }]);
    const svc = new UsersService({ withTenant } as never, {} as never, {} as never, { denyFutureAccess: jest.fn() } as never, { invalidateUserSessions } as never, emailNotAccepted());
    await svc.update('c1', 'admin', 'super_admin', 't', { companyRole: 'project_manager' } as never);
    expect(invalidateUserSessions).toHaveBeenCalledWith('t', 'role_changed');
    invalidateUserSessions.mockClear();
    await svc.update('c1', 't', 'civil_engineer', 't', { onboardingCompleted: true } as never);
    expect(invalidateUserSessions).not.toHaveBeenCalled();
  });

  it('UsersService.update with isActive:false revokes refresh tokens, sets the deny-list and invalidates; deactivate() also invalidates', async () => {
    const invalidateUserSessions = jest.fn(); const denyFutureAccess = jest.fn();
    const withTenant = jest.fn().mockResolvedValue([{ id: 't', companyRole: 'civil_engineer', isActive: true, preferences: {}, count: 1 }]);
    const svc = new UsersService({ withTenant } as never, {} as never, {} as never, { denyFutureAccess } as never, { invalidateUserSessions } as never, emailNotAccepted());
    await svc.update('c1', 'admin', 'super_admin', 't', { isActive: false } as never);
    expect(denyFutureAccess).toHaveBeenCalledWith('t');
    expect(invalidateUserSessions).toHaveBeenCalledWith('t', 'deactivated');
    expect(withTenant.mock.calls.length).toBeGreaterThanOrEqual(3); // lookup, update, refresh-token revoke
    invalidateUserSessions.mockClear(); denyFutureAccess.mockClear();
    const w2 = jest.fn().mockResolvedValue({ count: 1 });
    const svc2 = new UsersService({ withTenant: w2 } as never, {} as never, {} as never, { denyFutureAccess } as never, { invalidateUserSessions } as never, emailNotAccepted());
    await svc2.deactivate('c1', 't');
    expect(invalidateUserSessions).toHaveBeenCalledWith('t', 'deactivated');
  });

  it('ProjectsService removeMember and revokePermission tell the chat layer to drop the user from the project room', async () => {
    const projectAccessRevoked = jest.fn();
    const withTenant = jest.fn().mockResolvedValue({ count: 1 });
    const svc = new ProjectsService({ withTenant } as never, {} as never, {} as never, {} as never, { projectAccessRevoked } as never);
    await svc.removeMember('c1', 'p1', 'u1');
    await svc.revokePermission('c1', 'p1', 'u1', 'manage_issues' as never);
    expect(projectAccessRevoked).toHaveBeenNthCalledWith(1, 'u1', 'p1');
    expect(projectAccessRevoked).toHaveBeenNthCalledWith(2, 'u1', 'p1');
  });
});

describe('ChatGateway session invalidation', () => {
  const membersOnlyAccess = { hasAllProjectsAccess: () => false } as unknown as ProjectAccessService;
  function make(stale: boolean) {
    const payload = { sub: 'u1', companyId: 'c1', companyRole: 'civil_engineer', email: 'e', exp: nowSec() + 600, iat: nowSec() - 60 };
    const listeners: { user?: (id: string) => void; project?: (u: string, p: string) => void } = {};
    const invalidation = {
      isStale: jest.fn().mockResolvedValue(stale),
      onUserInvalidated: (cb: (id: string) => void) => { listeners.user = cb; },
      onProjectAccessRevoked: (cb: (u: string, p: string) => void) => { listeners.project = cb; },
    };
    const db = { withSystemBypass: jest.fn().mockResolvedValue([{ id: 'c1' }]), withTenant: jest.fn().mockResolvedValue([]) };
    const gw = new ChatGateway({ verifyAsync: jest.fn().mockResolvedValue(payload) } as never, {} as never, db as never, { isDenied: jest.fn().mockResolvedValue(false) } as never, invalidation as never, membersOnlyAccess);
    const inRoom = { disconnectSockets: jest.fn(), socketsLeave: jest.fn() };
    gw.server = { in: jest.fn().mockReturnValue(inRoom) } as never;
    gw.onModuleInit();
    const client = { handshake: { auth: { token: 't' } }, data: {} as Record<string, unknown>, join: jest.fn(), disconnect: jest.fn() };
    return { gw, client, listeners, inRoom, invalidation };
  }
  it('rejects a socket handshake whose token predates an invalidation', async () => {
    const { gw, client } = make(true);
    await gw.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalled();
    expect(client.data.session).toBeUndefined();
  });
  it('accepts a fresh token and joins the per-user room', async () => {
    const { gw, client } = make(false);
    await gw.handleConnection(client as never);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.join).toHaveBeenCalledWith('user:u1');
  });
  it('disconnects a user\'s live sockets when their sessions are invalidated', () => {
    const { listeners, inRoom, gw } = make(false);
    listeners.user!('u1');
    expect((gw.server as unknown as { in: jest.Mock }).in).toHaveBeenCalledWith('user:u1');
    expect(inRoom.disconnectSockets).toHaveBeenCalledWith(true);
  });
  it('removes a user\'s sockets from a project room when their project access is revoked', () => {
    const { listeners, inRoom } = make(false);
    listeners.project!('u1', 'p1');
    expect(inRoom.socketsLeave).toHaveBeenCalledWith('project:p1');
  });
});
