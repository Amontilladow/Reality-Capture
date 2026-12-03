/* eslint-disable @typescript-eslint/no-explicit-any -- minimal test doubles for ExecutionContext and ConfigService */
import { ForbiddenException } from '@nestjs/common';
import { AllProjectsRoleGuard } from './all-projects-role.guard';
import { ALL_PROJECTS_ACCESS_ROLES, ProjectAccessService } from '../authorization/project-access.service';

const ctx = (user?: { companyRole: string }) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
const guard = (extra = '') => new AllProjectsRoleGuard(new ProjectAccessService({} as any, { get: (k: string) => (k === 'app.projectAccessExtraRoles' ? extra : undefined) } as any));

describe('AllProjectsRoleGuard (audit endpoints)', () => {
  it.each([...ALL_PROJECTS_ACCESS_ROLES])('admits %s', (r) => { expect(guard().canActivate(ctx({ companyRole: r }))).toBe(true); });
  it.each(['technical_director', 'project_director', 'bim_manager', 'project_manager', 'qa_qc_manager', 'commercial_manager', 'consultant', 'employee'])(
    'refuses %s with INSUFFICIENT_ROLE regardless of role weight', (r) => {
      expect(() => guard().canActivate(ctx({ companyRole: r }))).toThrow(ForbiddenException);
      try { guard().canActivate(ctx({ companyRole: r })); } catch (e: any) { expect(e.getResponse().code).toBe('INSUFFICIENT_ROLE'); }
    });
  it('refuses a request with no user', () => { expect(guard().canActivate(ctx(undefined))).toBe(false); });
  it('honours PROJECT_ACCESS_EXTRA_ROLES, so audit and project access stay in step', () => {
    expect(guard('technical_director').canActivate(ctx({ companyRole: 'technical_director' }))).toBe(true);
  });
});
