import { describe, it, expect } from 'vitest';
import { ORG_MODULES, ORG_ACTIONS, CATEGORY_PERMISSION_MATRIX, categoryCan } from '../../../../packages/types/src/org-permission.types';
import { ORG_CATEGORIES } from '../../../../packages/types/src/user.types';

describe('org-permission.types matrix shape', () => {
  it('has a row for every module and every category, with only known actions', () => {
    expect(Object.keys(CATEGORY_PERMISSION_MATRIX).sort()).toEqual([...ORG_MODULES].sort());
    for (const m of ORG_MODULES) {
      expect(Object.keys(CATEGORY_PERMISSION_MATRIX[m]).sort()).toEqual([...ORG_CATEGORIES].sort());
      for (const c of ORG_CATEGORIES) {
        for (const a of CATEGORY_PERMISSION_MATRIX[m][c]) expect(ORG_ACTIONS).toContain(a);
      }
    }
  });

  it('engineering_manager holds every action on every module', () => {
    for (const m of ORG_MODULES) for (const a of ORG_ACTIONS) expect(categoryCan('engineering_manager', m, a)).toBe(true);
  });

  it('every category that can act on a module can also view it', () => {
    for (const m of ORG_MODULES) {
      for (const c of ORG_CATEGORIES) {
        const actions = CATEGORY_PERMISSION_MATRIX[m][c];
        if (actions.length > 0) expect(actions).toContain('view');
      }
    }
  });

  it('view_only only ever views, apart from raising and editing issues', () => {
    for (const a of ['create', 'view', 'edit'] as const) expect(categoryCan('view_only', 'issues', a)).toBe(true);
    for (const a of ['approve', 'close'] as const) expect(categoryCan('view_only', 'issues', a)).toBe(false);
    expect(categoryCan('management', 'issues', 'create')).toBe(false);
    for (const m of ORG_MODULES.filter((x) => x !== 'issues')) {
      expect(categoryCan('view_only', m, 'view')).toBe(true);
      for (const a of ['create', 'edit', 'approve', 'close'] as const) expect(categoryCan('view_only', m, a)).toBe(false);
    }
  });
});

describe('categoryCan specific grants', () => {
  it('RFIs: document control may close, consultants approve but never create', () => {
    expect(categoryCan('document_control', 'rfis', 'close')).toBe(true);
    expect(categoryCan('document_control', 'rfis', 'approve')).toBe(true);
    expect(categoryCan('consultant_reviewer', 'rfis', 'approve')).toBe(true);
    expect(categoryCan('consultant_reviewer', 'rfis', 'create')).toBe(false);
    expect(categoryCan('subcontractor', 'rfis', 'create')).toBe(true);
  });

  it('document control holds everything the engineering team holds', () => {
    for (const module of ORG_MODULES) {
      for (const action of CATEGORY_PERMISSION_MATRIX[module].engineering_team) {
        expect(categoryCan('document_control', module, action)).toBe(true);
      }
    }
  });

  it('drawings: construction team is view-only', () => {
    expect(categoryCan('construction_team', 'drawings', 'view')).toBe(true);
    expect(categoryCan('construction_team', 'drawings', 'edit')).toBe(false);
    expect(categoryCan('engineering_team', 'drawings', 'approve')).toBe(true);
  });

  it('subcontractor has no BIM access at all', () => {
    for (const a of ORG_ACTIONS) expect(categoryCan('subcontractor', 'bim', a)).toBe(false);
  });

  it('QA/QC team closes issues and checklists; management only views', () => {
    expect(categoryCan('qaqc_team', 'issues_snags', 'close')).toBe(true);
    expect(categoryCan('qaqc_team', 'qaqc_checklists', 'approve')).toBe(true);
    expect(categoryCan('management', 'issues_snags', 'edit')).toBe(false);
  });

  it('document approvals: management views and approves', () => {
    expect(categoryCan('management', 'document_approvals', 'approve')).toBe(true);
    expect(categoryCan('management', 'document_approvals', 'view')).toBe(true);
    expect(categoryCan('management', 'document_approvals', 'create')).toBe(false);
    expect(categoryCan('document_control', 'document_approvals', 'edit')).toBe(true);
  });
});
