import { canDownloadDrawingPdfByRole, downloadsApprovedOnlyByRole, hasFullAccessByRole } from '@engineeringos/types';
import { OrgCategoryPermissionService } from './org-category-permission.service';
import { ProjectAuthorizationService } from './project-authorization.service';

const db = { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => unknown) => fn(() => Promise.resolve([]))) };
const user = (companyRole: string) => ({ id: 'u', companyId: 'c', companyRole }) as never;

describe('full access to Documents Hub, RFIs and Reality Capture (owner, 30 Dec 2026)', () => {
  it.each(['technical_manager', 'technical_coordinator', 'project_document_controller', 'civil_engineer', 'bim_manager'])('%s', async (role) => {
    const org = new OrgCategoryPermissionService(db as never);
    for (const m of ['drawings', 'rfis', 'bim'] as const) {
      expect(await org.canPerformAction(user(role), 'p', m, 'approve')).toBe(true);
    }
    const project = new ProjectAuthorizationService(db as never);
    expect(await project.hasProjectPermission(user(role), 'p', 'manage_rfis')).toBe(true);
    expect(await project.hasProjectPermission(user(role), 'p', 'manage_project_records')).toBe(false); // deletes
    expect(canDownloadDrawingPdfByRole(role as never)).toBe(true);
  });

  it.each(['architectural_draftsman', 'architectural_bim_modeler', 'civil_draftsman', 'civil_bim_modeler', 'mep_draftsman', 'mep_bim_modeler'])(
    '%s creates and views but never approves (owner, 2 Jan 2027)', async (role) => {
      const org = new OrgCategoryPermissionService(db as never);
      for (const m of ['drawings', 'rfis', 'bim', 'document_approvals', 'issues_snags', 'qaqc_checklists'] as const) {
        expect(await org.canPerformAction(user(role), 'p', m, 'approve')).toBe(false);
      }
      expect(await org.canPerformAction(user(role), 'p', 'drawings', 'create')).toBe(true);
      expect(await org.canPerformAction(user(role), 'p', 'bim', 'edit')).toBe(true);
      expect(await org.canPerformAction(user(role), 'p', 'rfis', 'view')).toBe(true);
      const project = new ProjectAuthorizationService(db as never);
      expect(await project.hasProjectPermission(user(role), 'p', 'raise_rfis')).toBe(true);
      expect(await project.hasProjectPermission(user(role), 'p', 'manage_rfis')).toBe(false);
      expect(await project.hasProjectPermission(user(role), 'p', 'approve_rfis')).toBe(false);
    });

  it('a draftsman who is Project Lead on the project can still approve', async () => {
    const leadDb = { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => unknown) => fn(() => Promise.resolve([{ role: 'project_lead' }]))) };
    const org = new OrgCategoryPermissionService(leadDb as never);
    expect(await org.canPerformAction(user('mep_draftsman'), 'p', 'drawings', 'approve')).toBe(true);
  });

  it('leaves construction, QA/QC and outside parties alone', () => {
    for (const role of ['pmc_civil_engineer', 'client_civil_engineer', 'sub_civil_engineer', 'ldc_structural_engineer', 'project_engineer', 'noc_engineer', 'planning_engineer', 'qaqc_engineer']) {
      expect(hasFullAccessByRole(role)).toBe(false);
    }
    expect(downloadsApprovedOnlyByRole('project_engineer')).toBe(true);
  });
});
