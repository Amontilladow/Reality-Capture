import { describe, it, expect } from 'vitest';
import {
  COMPANY_ROLES,
  SITE_RESTRICTED_COMPANY_ROLES,
  RETIRED_COMPANY_ROLES,
  DORMANT_COMPANY_ROLES,
  ASSIGNABLE_COMPANY_ROLES,
  SELF_REQUESTABLE_COMPANY_ROLES,
  PROJECT_ROLES,
  COMPANY_ROLE_WEIGHT,
  ORG_CATEGORIES,
  COMPANY_ROLE_TO_ORG_CATEGORY,
  getOrgCategory,
  SECTION_7_VIEW_ONLY_COMPANY_ROLES,
  ORG_TITLES,
  PROJECT_ROLE_WEIGHT,
  PROJECT_PERMISSIONS,
  COMPANY_ROLE_PICKER_GROUPS,
  pickerGroupOf,
  PARTY_PICKER_GROUP_IDS,
  SUBCONTRACTOR_COMPANY_ROLES,
  canDelegateTasks,
  type CompanyRole,
} from '../../../../packages/types/src/user.types';

describe('user.types: company roles', () => {
  it('has no duplicate company roles', () => {
    expect(new Set(COMPANY_ROLES).size).toBe(COMPANY_ROLES.length);
  });

  it('gives every company role a weight and an org category', () => {
    for (const role of COMPANY_ROLES) {
      expect(typeof COMPANY_ROLE_WEIGHT[role]).toBe('number');
      expect(ORG_CATEGORIES).toContain(COMPANY_ROLE_TO_ORG_CATEGORY[role]);
    }
    expect(Object.keys(COMPANY_ROLE_WEIGHT).sort()).toEqual([...COMPANY_ROLES].sort());
    expect(Object.keys(COMPANY_ROLE_TO_ORG_CATEGORY).sort()).toEqual([...COMPANY_ROLES].sort());
  });

  it('orders the top of the weight hierarchy', () => {
    expect(COMPANY_ROLE_WEIGHT.super_admin).toBe(100);
    expect(COMPANY_ROLE_WEIGHT.company_admin).toBeGreaterThan(COMPANY_ROLE_WEIGHT.engineering_manager);
    expect(COMPANY_ROLE_WEIGHT.engineering_manager).toBeGreaterThan(COMPANY_ROLE_WEIGHT.project_manager);
    for (const role of COMPANY_ROLES) {
      expect(COMPANY_ROLE_WEIGHT[role]).toBeLessThanOrEqual(COMPANY_ROLE_WEIGHT.super_admin);
    }
  });

  it('retired and dormant roles are real roles but not assignable', () => {
    for (const r of [...RETIRED_COMPANY_ROLES, ...DORMANT_COMPANY_ROLES]) {
      expect(COMPANY_ROLES as readonly string[]).toContain(r);
      expect(ASSIGNABLE_COMPANY_ROLES as readonly string[]).not.toContain(r);
    }
    expect(ASSIGNABLE_COMPANY_ROLES.length).toBe(
      COMPANY_ROLES.length - RETIRED_COMPANY_ROLES.length - DORMANT_COMPANY_ROLES.length,
    );
  });

  it('self-requestable roles exclude super_admin but keep other assignable roles', () => {
    expect(SELF_REQUESTABLE_COMPANY_ROLES as readonly string[]).not.toContain('super_admin');
    expect(ASSIGNABLE_COMPANY_ROLES as readonly string[]).toContain('super_admin');
    expect(SELF_REQUESTABLE_COMPANY_ROLES.length).toBe(ASSIGNABLE_COMPANY_ROLES.length - 1);
    expect(SELF_REQUESTABLE_COMPANY_ROLES as readonly string[]).toContain('engineering_manager');
  });

  it('site-restricted roles are real company roles', () => {
    expect(SITE_RESTRICTED_COMPANY_ROLES).toEqual(['construction_manager', 'project_engineer', 'senior_project_engineer']);
    for (const r of SITE_RESTRICTED_COMPANY_ROLES) expect(COMPANY_ROLES).toContain(r);
  });

  it('section 7 view-only roles are all management category', () => {
    for (const r of SECTION_7_VIEW_ONLY_COMPANY_ROLES) {
      expect(COMPANY_ROLES).toContain(r);
      expect(getOrgCategory(r)).toBe('management');
    }
    expect(SECTION_7_VIEW_ONLY_COMPANY_ROLES).not.toContain('company_admin');
  });
});

describe('user.types: getOrgCategory', () => {
  it('maps known roles to their categories', () => {
    expect(getOrgCategory('super_admin')).toBe('management');
    expect(getOrgCategory('engineering_manager')).toBe('engineering_manager');
    expect(getOrgCategory('technical_director')).toBe('engineering_team');
    expect(getOrgCategory('project_manager')).toBe('construction_team');
    expect(getOrgCategory('qa_qc_manager')).toBe('qaqc_team');
    expect(getOrgCategory('project_document_controller')).toBe('document_control');
    expect(getOrgCategory('client_representative')).toBe('view_only');
    expect(getOrgCategory('pmc_project_director')).toBe('consultant_reviewer');
    expect(getOrgCategory('sub_project_director')).toBe('subcontractor');
  });

  it('fails closed to view_only for an unknown role', () => {
    expect(getOrgCategory('not_a_role' as CompanyRole)).toBe('view_only');
  });
});

describe('user.types: project roles and permissions', () => {
  it('gives every project role a weight, subcontractor lowest', () => {
    expect(Object.keys(PROJECT_ROLE_WEIGHT).sort()).toEqual([...PROJECT_ROLES].sort());
    expect(PROJECT_ROLE_WEIGHT.project_lead).toBe(100);
    const min = Math.min(...Object.values(PROJECT_ROLE_WEIGHT));
    expect(PROJECT_ROLE_WEIGHT.subcontractor).toBe(min);
    expect(PROJECT_ROLE_WEIGHT.viewer).toBeGreaterThan(PROJECT_ROLE_WEIGHT.subcontractor);
  });

  it('lists unique project permissions including the RFI grants', () => {
    expect(new Set(PROJECT_PERMISSIONS).size).toBe(PROJECT_PERMISSIONS.length);
    expect(PROJECT_PERMISSIONS).toContain('manage_rfis');
    expect(PROJECT_PERMISSIONS).toContain('approve_rfis');
  });

  it('has an ORG_TITLES entry for every category plus external', () => {
    for (const c of ORG_CATEGORIES) expect(Array.isArray(ORG_TITLES[c])).toBe(true);
    expect(ORG_TITLES.management).toEqual(['Chairman', 'General Manager', 'Operations Manager']);
    expect(ORG_TITLES.external).toEqual(['Subcontractor (guest account)']);
  });
});

describe('user.types: picker groups', () => {
  it('uses only real, non-retired roles and no role in two groups', () => {
    const seen = new Set<string>();
    for (const g of COMPANY_ROLE_PICKER_GROUPS) {
      for (const r of g.roles) {
        expect(COMPANY_ROLES).toContain(r);
        expect(RETIRED_COMPANY_ROLES as readonly string[]).not.toContain(r);
        expect(seen.has(r)).toBe(false);
        seen.add(r);
      }
    }
  });

  it('pickerGroupOf finds a role group or returns undefined', () => {
    expect(pickerGroupOf('engineering_manager')).toBe('engineering_manager');
    expect(pickerGroupOf('super_admin')).toBe('management');
    expect(pickerGroupOf('qaqc_inspector')).toBe('qaqc_team');
    expect(pickerGroupOf('technical_director')).toBeUndefined();
  });

  it('every party group offers planning manager and planning engineer grades', () => {
    for (const id of PARTY_PICKER_GROUP_IDS) {
      const group = COMPANY_ROLE_PICKER_GROUPS.find((g) => g.id === id);
      expect(group).toBeDefined();
      const roles = group!.roles as readonly string[];
      expect(roles.some((r) => r.endsWith('planning_manager'))).toBe(true);
      expect(roles.some((r) => /senior.*planning_engineer$/.test(r))).toBe(true);
      expect(roles.some((r) => r.endsWith('planning_engineer') && !r.includes('senior'))).toBe(true);
    }
  });

  it('SUBCONTRACTOR_COMPANY_ROLES holds exactly the subcontractor-category roles', () => {
    expect(SUBCONTRACTOR_COMPANY_ROLES.length).toBeGreaterThan(0);
    expect(SUBCONTRACTOR_COMPANY_ROLES).toContain('sub_project_director');
    for (const r of SUBCONTRACTOR_COMPANY_ROLES) expect(getOrgCategory(r)).toBe('subcontractor');
    const expected = COMPANY_ROLES.filter((r) => COMPANY_ROLE_TO_ORG_CATEGORY[r] === 'subcontractor');
    expect(SUBCONTRACTOR_COMPANY_ROLES).toEqual(expected);
  });
});

describe('user.types: canDelegateTasks', () => {
  it('denies empty roles', () => {
    expect(canDelegateTasks(null)).toBe(false);
    expect(canDelegateTasks(undefined)).toBe(false);
    expect(canDelegateTasks('')).toBe(false);
  });

  it('denies draftsmen and BIM modelers on either side', () => {
    expect(canDelegateTasks('architectural_draftsman')).toBe(false);
    expect(canDelegateTasks('mep_bim_modeler')).toBe(false);
    expect(canDelegateTasks('sub_civil_draftsman')).toBe(false);
  });

  it('allows other positions', () => {
    expect(canDelegateTasks('engineering_manager')).toBe(true);
    expect(canDelegateTasks('bim_coordinator')).toBe(true);
    expect(canDelegateTasks('modeler_lead')).toBe(true);
  });
});
