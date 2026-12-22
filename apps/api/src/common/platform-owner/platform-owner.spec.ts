/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ExecutionContext */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PlatformOwnerService } from './platform-owner.service';
import { PlatformOwnerGuard, PlatformOwnerOnly, EngineeringTool } from './platform-owner.guard';
import { makeFakeDb } from '../../test-utils/fake-db';

const OWNER = { id: 'u-owner', email: 'Owner@Example.test', companyId: 'c-1' };
const cfg = (env: Record<string, string>) => ({ get: (k: string) => env[k] }) as any;
const ENV = { PLATFORM_OWNER_EMAILS: 'owner@example.test, second@example.test', PLATFORM_OWNER_COMPANY_IDS: 'c-1' };
const ownerRow = (over: Record<string, unknown> = {}) => [{ email: 'owner@example.test', isActive: true, emailVerified: true, ...over }];

function svc(env: Record<string, string>, rows: unknown[] = ownerRow()) {
  const { db, calls } = makeFakeDb([{ match: /FROM users/, result: rows }]);
  return { s: new PlatformOwnerService(cfg(env), db), calls };
}

describe('PlatformOwnerService (identity is configuration + database verified, never a role)', () => {
  it('accepts the configured email in the pinned company when the DB row is active and verified (case-insensitive)', async () => {
    expect(await svc(ENV).s.isPlatformOwner(OWNER)).toBe(true);
  });
  it('fails closed when nothing is configured', async () => {
    expect(await svc({}).s.isPlatformOwner(OWNER)).toBe(false);
    expect(await svc({ PLATFORM_OWNER_EMAILS: 'owner@example.test' }).s.isPlatformOwner(OWNER)).toBe(false); // no company pin
    expect(await svc({ PLATFORM_OWNER_COMPANY_IDS: 'c-1' }).s.isPlatformOwner(OWNER)).toBe(false); // no emails
  });
  it('rejects the same email inside a different company (emails are only unique per company)', async () => {
    expect(await svc(ENV).s.isPlatformOwner({ ...OWNER, companyId: 'attacker-co' })).toBe(false);
  });
  it('rejects an email that is not on the list, whatever the role', async () => {
    expect(await svc(ENV).s.isPlatformOwner({ ...OWNER, email: 'admin@example.test', companyRole: 'super_admin' } as any)).toBe(false);
  });
  it('re-checks the database: deactivated, unverified, missing or changed email all fail', async () => {
    expect(await svc(ENV, ownerRow({ isActive: false })).s.isPlatformOwner(OWNER)).toBe(false);
    expect(await svc(ENV, ownerRow({ emailVerified: false })).s.isPlatformOwner(OWNER)).toBe(false);
    expect(await svc(ENV, []).s.isPlatformOwner(OWNER)).toBe(false);
    expect(await svc(ENV, ownerRow({ email: 'someone.else@example.test' })).s.isPlatformOwner(OWNER)).toBe(false);
  });
  it('fails closed on a database error', async () => {
    const s = new PlatformOwnerService(cfg(ENV), { withTenant: () => Promise.reject(new Error('db down')) } as any);
    expect(await s.isPlatformOwner(OWNER)).toBe(false);
  });
  it('does not query the database for a clearly non-owner token', async () => {
    const { s, calls } = svc(ENV);
    await s.isPlatformOwner({ ...OWNER, email: 'x@y.test' });
    expect(calls).toHaveLength(0);
  });
  it('engineering tools are owner-only unless ENGINEERING_TOOLS_PUBLIC=true', () => {
    expect(svc({}).s.engineeringToolsPublic).toBe(false);
    expect(svc({ ENGINEERING_TOOLS_PUBLIC: 'true' }).s.engineeringToolsPublic).toBe(true);
  });
});

describe('PlatformOwnerGuard', () => {
  function ctx(handler: object, cls: object, user: unknown) {
    const req: any = { user };
    return { req, c: { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => handler, getClass: () => cls } as any };
  }
  class Plain {} class Hidden {} class Tool {}
  PlatformOwnerOnly('hidden')(Hidden);
  EngineeringTool()(Tool);
  const forbiddenHandler = function () { return 1; };
  PlatformOwnerOnly()(undefined as any, 'x', { value: forbiddenHandler });
  const guard = (owner: boolean, pub = false) => new PlatformOwnerGuard({ isPlatformOwner: async () => owner, engineeringToolsPublic: pub } as any);

  it('lets ungated routes through', async () => { expect(await guard(false).canActivate(ctx(() => 1, Plain, {}).c)).toBe(true); });
  it('hidden owner-only: owner passes, everyone else gets 404', async () => {
    expect(await guard(true).canActivate(ctx(() => 1, Hidden, OWNER).c)).toBe(true);
    await expect(guard(false).canActivate(ctx(() => 1, Hidden, { ...OWNER, companyRole: 'company_admin' }).c)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('forbidden-mode owner-only: non-owner gets 403 PLATFORM_OWNER_ONLY', async () => {
    await expect(guard(false).canActivate(ctx(forbiddenHandler, Plain, OWNER).c)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('engineering tool: owner only by default, everyone when switched public', async () => {
    await expect(guard(false).canActivate(ctx(() => 1, Tool, OWNER).c)).rejects.toBeInstanceOf(NotFoundException);
    expect(await guard(true).canActivate(ctx(() => 1, Tool, OWNER).c)).toBe(true);
    expect(await guard(false, true).canActivate(ctx(() => 1, Tool, OWNER).c)).toBe(true);
  });
  it('engineering tool: the technical and BIM team may use it by company role; others still get 404, and owner-only areas stay owner-only', async () => {
    for (const role of ['super_admin', 'technical_coordinator', 'technical_manager', 'bim_coordinator', 'bim_lead', 'bim_manager']) {
      expect(await guard(false).canActivate(ctx(() => 1, Tool, { ...OWNER, companyRole: role }).c)).toBe(true);
    }
    for (const role of ['company_admin', 'project_engineer', 'site_engineer']) {
      await expect(guard(false).canActivate(ctx(() => 1, Tool, { ...OWNER, companyRole: role }).c)).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(guard(false).canActivate(ctx(() => 1, Hidden, { ...OWNER, companyRole: 'bim_lead' }).c)).rejects.toBeInstanceOf(NotFoundException);
  });
});
