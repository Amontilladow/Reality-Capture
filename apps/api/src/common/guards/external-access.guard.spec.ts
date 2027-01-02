import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { accessAllows, defaultAccess, outsideSlotOfRole } from '@engineeringos/types';
import type { ExternalAccessService } from '../authorization/external-access.service';
import { ExternalAccessGuard } from './external-access.guard';

const PID = '11111111-1111-4111-8111-111111111111';
const context = (method: string, path: string, companyRole = 'pmc_civil_engineer') =>
  ({ getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ method, path, user: { id: 'u', companyId: 'c', companyRole } }) }) }) as unknown as ExecutionContext;
const guardWith = (mine: unknown) =>
  new ExternalAccessGuard({ forUser: () => Promise.resolve(mine) } as unknown as ExternalAccessService, { getAllAndOverride: () => false } as unknown as Reflector);

describe('outside party module access', () => {
  const guard = guardWith({ slot: 'pmc', modules: { rfis: 'write', drawings: 'read' } });

  it.each([
    ['GET', ''], ['GET', '/members'], ['GET', '/rfis'], ['POST', '/rfis'], ['GET', '/drawings/x'],
  ])('allows %s %s', async (method, tail) => {
    await expect(guard.canActivate(context(method, `/api/v1/projects/${PID}${tail}`))).resolves.toBe(true);
  });

  it.each([
    ['PATCH', ''], ['POST', '/drawings'], ['GET', '/nexus/overview'], ['GET', '/risk'], ['GET', '/site-drawings'], ['GET', '/captures'], ['POST', '/members'],
  ])('refuses %s %s', async (method, tail) => {
    await expect(guard.canActivate(context(method, `/api/v1/projects/${PID}${tail}`))).rejects.toThrow(ForbiddenException);
  });

  it('leaves the main contractor alone', async () => {
    await expect(guardWith(null).canActivate(context('POST', `/api/v1/projects/${PID}/nexus/boq`, 'project_manager'))).resolves.toBe(true);
  });

  it('starts consultants on RFIs and the client on nothing', () => {
    expect(defaultAccess(outsideSlotOfRole('resident_engineer')!)).toEqual({ rfis: 'write' });
    expect(defaultAccess(outsideSlotOfRole('client_representative')!)).toEqual({});
    expect(outsideSlotOfRole('sub_project_manager')).toBe('subcontractor');
    expect(outsideSlotOfRole('project_quantity_surveyor')).toBeUndefined();
    expect(accessAllows({ qaqc: 'write' }, 'POST', 'captures/upload-url')).toBe(true);
  });
});
