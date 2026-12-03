/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ExecutionContext */
import { GisPrepController } from './gis-prep.controller';
import { PlatformOwnerGuard, ENGINEERING_TOOLS_KEY } from '../../common/platform-owner/platform-owner.guard';
import { NotFoundException } from '@nestjs/common';

// GIS preparation is an Engineering Tool: preserved in full, but callable only by the Platform Owner unless
// ENGINEERING_TOOLS_PUBLIC=true is set. These tests pin that gate; the GIS service/processor specs cover behaviour.
describe('GIS preparation access gate', () => {
  it('the whole controller carries the engineering-tool marker and PlatformOwnerGuard', () => {
    expect(Reflect.getMetadata(ENGINEERING_TOOLS_KEY, GisPrepController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', GisPrepController)).toContain(PlatformOwnerGuard);
  });
  it('an ordinary user (even Company Admin) is refused with 404; the owner is admitted; public mode reopens it', async () => {
    const ctx = (user: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }), getHandler: () => GisPrepController.prototype.listJobs, getClass: () => GisPrepController }) as any;
    const g = (owner: boolean, pub: boolean) => new PlatformOwnerGuard({ isPlatformOwner: async () => owner, engineeringToolsPublic: pub } as any);
    await expect(g(false, false).canActivate(ctx({ companyRole: 'company_admin' }))).rejects.toBeInstanceOf(NotFoundException);
    expect(await g(true, false).canActivate(ctx({}))).toBe(true);
    expect(await g(false, true).canActivate(ctx({ companyRole: 'site_engineer' }))).toBe(true);
  });
  it('every original GIS route is still present (nothing was removed)', () => {
    const names = Object.getOwnPropertyNames(GisPrepController.prototype);
    for (const n of ['createJob', 'deleteJob', 'getJob', 'getUploadUrl', 'listJobs', 'rerunJob']) expect(names).toContain(n);
  });
});
