import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { canManageCadWorkstations } from '@engineeringos/types';
import { CadAdminAccessGuard } from './cad-admin-access.guard';

const ctx = (req: Record<string, unknown>) =>
  ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;

describe('CadAdminAccessGuard', () => {
  const guard = new CadAdminAccessGuard();

  it.each(['technical_manager', 'technical_coordinator', 'bim_coordinator', 'bim_lead', 'bim_manager', 'architectural_bim_coordinator', 'civil_bim_coordinator', 'company_admin', 'super_admin'])(
    'lets %s manage CAD workstations', (companyRole) => {
      expect(guard.canActivate(ctx({ user: { companyRole } }))).toBe(true);
      expect(canManageCadWorkstations(companyRole)).toBe(true);
    });

  it.each(['project_manager', 'project_engineer', 'subcontractor', 'consultant', undefined])('refuses %s with 403', (companyRole) => {
    expect(() => guard.canActivate(ctx({ user: { companyRole } }))).toThrow(ForbiddenException);
    expect(canManageCadWorkstations(companyRole)).toBe(false);
  });

  it('always lets the verified Platform Owner through', () => {
    expect(guard.canActivate(ctx({ user: { companyRole: 'project_engineer' }, platformOwner: true }))).toBe(true);
  });
});
