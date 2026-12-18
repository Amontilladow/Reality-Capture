import { ForbiddenException } from '@nestjs/common';
import { canDeleteDrawingByRole, canDownloadDrawingPdfByRole, getOrgCategory } from '@engineeringos/types';
import type { AuthenticatedUser, CompanyRole } from '@engineeringos/types';
import { SiteDrawingsController } from './site-drawings.controller';

const user = (companyRole: CompanyRole) => ({ id: 'u1', companyId: 'c1', companyRole }) as AuthenticatedUser;

function make(hasGrant: boolean) {
  const svc = { delete: jest.fn().mockResolvedValue(undefined), bulkDelete: jest.fn().mockResolvedValue({ deleted: 2, failed: 0 }) };
  const projectAuth = { hasProjectPermission: jest.fn().mockResolvedValue(hasGrant) };
  const ctrl = new SiteDrawingsController(svc as never, {} as never, projectAuth as never);
  return { ctrl, svc, projectAuth };
}

describe('who may delete drawings in the Site Drawing Hub', () => {
  it('the Technical Coordinator may, with no project grant', async () => {
    const { ctrl, svc } = make(false);
    await ctrl.deleteDrawing(user('technical_coordinator'), 'p1', 'd1');
    expect(svc.delete).toHaveBeenCalledWith('c1', 'p1', 'd1');
    await ctrl.bulkDeleteDrawings(user('technical_coordinator'), 'p1', { ids: ['a', 'b'] } as never);
    expect(svc.bulkDelete).toHaveBeenCalled();
  });

  it('the existing rule still works: a manage_project_records grant (or Project Lead) may delete', async () => {
    const { ctrl, svc, projectAuth } = make(true);
    await ctrl.deleteDrawing(user('civil_engineer'), 'p1', 'd1');
    expect(projectAuth.hasProjectPermission).toHaveBeenCalledWith('c1', 'civil_engineer', 'u1', 'p1', 'manage_project_records');
    expect(svc.delete).toHaveBeenCalled();
  });

  it('everyone else is refused, on single and bulk delete, and nothing is deleted', async () => {
    for (const role of ['technical_manager', 'construction_manager', 'project_engineer', 'bim_coordinator'] as CompanyRole[]) {
      const { ctrl, svc } = make(false);
      await expect(ctrl.deleteDrawing(user(role), 'p1', 'd1')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.bulkDeleteDrawings(user(role), 'p1', { ids: ['a'] } as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(svc.delete).not.toHaveBeenCalled();
      expect(svc.bulkDelete).not.toHaveBeenCalled();
    }
  });

  it('only the Technical Coordinator gets the role-based delete', () => {
    expect(canDeleteDrawingByRole('technical_coordinator')).toBe(true);
    expect(canDeleteDrawingByRole('technical_manager')).toBe(false);
    expect(canDeleteDrawingByRole('construction_manager')).toBe(false);
  });
});

describe('who is offered Download PDF', () => {
  it('Technical Coordinator, Technical Manager and the whole Construction Team category', () => {
    expect(canDownloadDrawingPdfByRole('technical_coordinator')).toBe(true);
    expect(canDownloadDrawingPdfByRole('technical_manager')).toBe(true);
    expect(canDownloadDrawingPdfByRole('super_admin')).toBe(true);
    expect(canDownloadDrawingPdfByRole('company_admin')).toBe(true);
    for (const role of ['project_director', 'project_manager', 'construction_manager', 'planning_engineer', 'project_engineer', 'noc_engineer'] as CompanyRole[]) {
      expect(getOrgCategory(role)).toBe('construction_team');
      expect(canDownloadDrawingPdfByRole(role)).toBe(true);
    }
  });
  it('not offered to roles outside those groups', () => {
    for (const role of ['qa_qc_manager', 'client_representative', 'bim_coordinator'] as CompanyRole[]) expect(canDownloadDrawingPdfByRole(role)).toBe(false);
  });
});
