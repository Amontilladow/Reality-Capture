import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { MainContractorOnlyGuard } from './main-contractor-only.guard';

const as = (companyRole: string) => ({ switchToHttp: () => ({ getRequest: () => ({ user: { companyRole } }) }) }) as unknown as ExecutionContext;

describe('MainContractorOnlyGuard', () => {
  const guard = new MainContractorOnlyGuard();

  it.each(['pmc_civil_engineer', 'pmc_document_controller', 'ldc_architect', 'resident_engineer', 'tp_design_manager', 'sub_project_manager', 'quantity_surveyor', 'client_representative'])('refuses %s', (role) => {
    expect(() => guard.canActivate(as(role))).toThrow(ForbiddenException);
  });

  it.each(['super_admin', 'project_manager', 'project_quantity_surveyor', 'site_engineer', 'civil_engineer'])('lets %s through', (role) => {
    expect(guard.canActivate(as(role))).toBe(true);
  });
});
