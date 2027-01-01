import { ForbiddenException } from '@nestjs/common';
import { canDeleteDrawingByRole, canDownloadDrawingPdfByRole, canEditDrawingDetailsByRole, parseDisciplineFromDrawingNumber, getOrgCategory, downloadsApprovedOnlyByRole, drawingDownloadBlockReason } from '@engineeringos/types';
import type { AuthenticatedUser, CompanyRole } from '@engineeringos/types';
import { SiteDrawingsController } from './site-drawings.controller';

const user = (companyRole: CompanyRole) => ({ id: 'u1', companyId: 'c1', companyRole }) as AuthenticatedUser;

function make(hasGrant: boolean, viaCategory = false, siteRestricted = false) {
  const svc = { bulkDownloadCurrent: jest.fn().mockResolvedValue({ buffer: Buffer.from('zip'), filename: 'drawings_x.zip', included: 1, skipped: 0 }), updateDrawing: jest.fn().mockResolvedValue({ id: 'd1' }), delete: jest.fn().mockResolvedValue(undefined), bulkDelete: jest.fn().mockResolvedValue({ deleted: 2, failed: 0 }) };
  const projectAuth = { hasProjectPermission: jest.fn().mockResolvedValue(hasGrant) };
  const ctrl = new SiteDrawingsController(svc as never, {} as never, projectAuth as never, { canPerformAction: jest.fn().mockResolvedValue(viaCategory) } as never, {} as never, svc as never, {} as never, {} as never, {} as never, {} as never, { isRestricted: jest.fn().mockResolvedValue(siteRestricted) } as never);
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
    expect(projectAuth.hasProjectPermission).toHaveBeenCalledWith({ companyId: 'c1', id: 'u1', companyRole: 'civil_engineer' }, 'p1', 'manage_project_records');
    expect(svc.delete).toHaveBeenCalled();
  });

  it('everyone else is refused, on single and bulk delete, and nothing is deleted', async () => {
    for (const role of ['technical_manager', 'construction_manager', 'project_engineer', 'qaqc_engineer'] as CompanyRole[]) {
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

describe('what the web app is told a person may do', () => {
  const allowed = async (role: CompanyRole, grant = false, viaCategory = false, siteRestricted = false) =>
    Object.entries((await make(grant, viaCategory, siteRestricted).ctrl.myPermissions(user(role), 'p1')).data).filter(([, v]) => v).map(([k]) => k);
  it.each<[string, CompanyRole, boolean, boolean, boolean, string[]]>([
    ['a grant on the project allows everything', 'civil_engineer', true, false, false, ['add', 'edit', 'editDetails', 'changeContractor', 'approve', 'delete']],
    ['a category that allows drawings, but not deleting', 'civil_engineer', false, true, false, ['add', 'edit', 'editDetails', 'changeContractor', 'approve']],
    ['the Technical Coordinator may delete by role', 'technical_coordinator', false, true, false, ['add', 'edit', 'editDetails', 'changeContractor', 'approve', 'delete']],
    ['a Project Manager only corrects details', 'project_manager', false, false, false, ['editDetails', 'changeContractor']],
    ['a Construction Manager is site-restricted, except for correcting details', 'construction_manager', true, false, true, ['editDetails']],
    ['a site engineer on this project gets nothing, even with a grant', 'civil_engineer', true, true, true, []],
    ['no right at all', 'client_representative', false, false, false, []],
  ])('%s', async (_who, role, grant, viaCategory, siteRestricted, expected) => {
    expect(await allowed(role, grant, viaCategory, siteRestricted)).toEqual(expected);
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
    for (const role of ['qa_qc_manager', 'client_representative', 'qaqc_engineer'] as CompanyRole[]) expect(canDownloadDrawingPdfByRole(role)).toBe(false);
  });
});

describe('who may correct a drawing\'s register details (PATCH)', () => {
  it.each(['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager', 'construction_manager', 'project_engineer', 'project_manager'] as CompanyRole[])('%s may, with no grant', async (role) => {
    const { ctrl, svc } = make(false);
    await ctrl.updateDrawing(user(role), 'p1', 'd1', { discipline: 'CW', originator: 'A B' } as never);
    expect(svc.updateDrawing).toHaveBeenCalledWith('c1', 'p1', 'd1', { discipline: 'CW', originator: 'A B' });
    expect(canEditDrawingDetailsByRole(role)).toBe(true);
  });
  it('existing paths still work: the Drawings category edit action, or a manage_project_records grant', async () => {
    await make(false, true).ctrl.updateDrawing(user('qaqc_engineer'), 'p1', 'd1', {} as never);
    await make(true, false).ctrl.updateDrawing(user('qaqc_engineer'), 'p1', 'd1', {} as never);
  });
  it('anyone else is refused and nothing is written', async () => {
    for (const role of ['qaqc_engineer', 'qa_qc_manager', 'client_representative'] as CompanyRole[]) {
      const { ctrl, svc } = make(false, false);
      await expect(ctrl.updateDrawing(user(role), 'p1', 'd1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(svc.updateDrawing).not.toHaveBeenCalled();
    }
  });
});

describe('discipline from the drawing number', () => {
  it.each([
    ['P0059-K00555-M4C-XXXX-XX-SD-CW-000004', 'CW'],
    ['P0059-K00555-M4C-RV06-00-SD-ST-000001', 'ST'],
    ['p0059-k00555-m4c-xxxx-xx-sd-mep-000002', 'MEP'],
  ])('%s -> %s', (n, d) => expect(parseDisciplineFromDrawingNumber(n)).toBe(d));
  it.each(['PR-169', 'A-101', '', 'P0059-SD-000004', 'P0059-XX-SDX-CW-1'])('"%s" has none (never guessed)', (n) => expect(parseDisciplineFromDrawingNumber(n)).toBeUndefined());
});

describe('who may bulk-download drawing PDFs (POST bulk-download)', () => {
  const res = () => ({ set: jest.fn() }) as never;
  it.each(['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager', 'construction_manager', 'project_engineer'] as CompanyRole[])('%s may', async (role) => {
    const { ctrl, svc } = make(false);
    await ctrl.bulkDownload(user(role), 'p1', { ids: ['a'] } as never, res());
    expect(svc.bulkDownloadCurrent).toHaveBeenCalledWith('c1', 'p1', 'u1', ['a'], role);
  });
  it.each(['qaqc_engineer', 'qa_qc_manager', 'client_representative'] as CompanyRole[])('%s may not, and nothing is read', async (role) => {
    const { ctrl, svc } = make(true, true); // even with a project grant: bulk download follows the download role set
    await expect(ctrl.bulkDownload(user(role), 'p1', { ids: ['a'] } as never, res())).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.bulkDownloadCurrent).not.toHaveBeenCalled();
  });
});

describe('who may delete or clear import activity', () => {
  function makeImports(hasGrant: boolean) {
    const imports = { deleteBatch: jest.fn().mockResolvedValue(undefined), listBatches: jest.fn().mockResolvedValue([{ id: 'b1' }, { id: 'b2' }]) };
    const projectAuth = { hasProjectPermission: jest.fn().mockResolvedValue(hasGrant) };
    const ctrl = new SiteDrawingsController({} as never, {} as never, projectAuth as never, {} as never, imports as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { ctrl, imports };
  }

  it('the Technical Coordinator may delete one batch and clear the whole log, with no project grant', async () => {
    const { ctrl, imports } = makeImports(false);
    await ctrl.deleteImportActivity(user('technical_coordinator'), 'p1', 'b1');
    expect(imports.deleteBatch).toHaveBeenCalledWith('c1', 'p1', 'b1');
    imports.deleteBatch.mockClear();
    const res = await ctrl.clearImportActivity(user('technical_coordinator'), 'p1');
    expect(imports.deleteBatch).toHaveBeenCalledTimes(2);
    expect(res.data).toMatchObject({ cleared: 2 });
  });

  it('a project grant still works, and everyone else is refused with nothing deleted', async () => {
    const granted = makeImports(true);
    await granted.ctrl.clearImportActivity(user('civil_engineer'), 'p1');
    expect(granted.imports.deleteBatch).toHaveBeenCalledTimes(2);
    const refused = makeImports(false);
    await expect(refused.ctrl.clearImportActivity(user('project_engineer'), 'p1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(refused.ctrl.deleteImportActivity(user('project_engineer'), 'p1', 'b1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(refused.imports.deleteBatch).not.toHaveBeenCalled();
  });
});

describe('Construction Team downloads approved, stamped copies only (Moe, 24 Dec 2026)', () => {
  const rev = (workflowStatus: string, extra: Record<string, unknown> = {}) => ({ workflowStatus, isSuperseded: false, storageKey: 'a/b.pdf', ...extra }) as never;
  it.each(['construction_manager', 'project_engineer', 'project_manager', 'senior_project_engineer'] as CompanyRole[])('%s is held to approved copies', (role) => {
    expect(downloadsApprovedOnlyByRole(role)).toBe(true);
    for (const s of ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION']) expect(drawingDownloadBlockReason(role, rev(s))).toBeNull();
    for (const s of ['UNDER_REVIEW', 'REVISE_RESUBMIT', 'REJECTED', 'WITHDRAWN', 'UNKNOWN']) expect(drawingDownloadBlockReason(role, rev(s))).toMatch(/approved copies/);
    expect(drawingDownloadBlockReason(role, rev('APPROVED', { isSuperseded: true }))).toMatch(/approved copies/);
    expect(drawingDownloadBlockReason(role, rev('APPROVED', { storageKey: 'a/b.docx' }))).toMatch(/stamped PDF/);
  });
  it.each(['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager'] as CompanyRole[])('%s keeps full download', (role) => {
    expect(downloadsApprovedOnlyByRole(role)).toBe(false);
    expect(drawingDownloadBlockReason(role, rev('UNDER_REVIEW'))).toBeNull();
  });
  it('roles that cannot download at all are still refused', () => {
    expect(drawingDownloadBlockReason('qaqc_engineer', rev('APPROVED'))).toMatch(/cannot download/);
  });
});
