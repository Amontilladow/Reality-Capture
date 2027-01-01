import { categoryCan, getOrgCategory, ORG_MODULES } from '@engineeringos/types';

describe("'consultant_reviewer' access (PMC and other outside reviewers)", () => {
  it('views every module', () => {
    for (const m of ORG_MODULES) expect(categoryCan('consultant_reviewer', m, 'view')).toBe(true);
  });

  it('approves RFIs and document approvals', () => {
    expect(categoryCan('consultant_reviewer', 'rfis', 'approve')).toBe(true);
    expect(categoryCan('consultant_reviewer', 'document_approvals', 'approve')).toBe(true);
  });

  it("never creates, edits or closes the contractor's records, apart from raising and editing issues", () => {
    expect(categoryCan('consultant_reviewer', 'issues', 'create')).toBe(true);
    expect(categoryCan('consultant_reviewer', 'issues', 'close')).toBe(false);
    for (const m of ORG_MODULES.filter((x) => x !== 'issues')) {
      for (const a of ['create', 'edit', 'close'] as const) expect(categoryCan('consultant_reviewer', m, a)).toBe(false);
    }
    expect(categoryCan('consultant_reviewer', 'drawings', 'approve')).toBe(false);
    expect(categoryCan('consultant_reviewer', 'qaqc_checklists', 'approve')).toBe(false);
  });

  it('puts PMC reviewers on it, and the PMC Document Controller on view only', () => {
    expect(getOrgCategory('pmc_project_manager')).toBe('consultant_reviewer');
    expect(getOrgCategory('senior_pmc_mep_engineer')).toBe('consultant_reviewer');
    expect(getOrgCategory('pmc_document_controller')).toBe('view_only');
  });
});
