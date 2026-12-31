import { describe, it, expect } from 'vitest';
import {
  QAQC_RECORD_TYPES,
  QAQC_TEAM_ROLES,
  QAQC_CONSTRUCTION_ROLES,
  SUPERVISION_INSPECTION_ROLES,
  QAQC_ADMIN_ROLES,
  QAQC_ISSUE_ROLES,
  QAQC_RESPOND_ROLES,
  QAQC_CONFIRM_ROLES_BY_KIND,
  QAQC_ISSUE_OR_RESPOND_ROLES,
  QAQC_ANY_CONFIRM_ROLES,
  qaqcRoleAllowed,
} from '../../../../packages/types/src/qaqc-roles';
import { SUBCONTRACTOR_COMPANY_ROLES } from '../../../../packages/types/src/user.types';

describe('qaqcRoleAllowed', () => {
  it('refuses a missing role', () => {
    expect(qaqcRoleAllowed(undefined, QAQC_ISSUE_ROLES, 'ncr')).toBe(false);
    expect(qaqcRoleAllowed('', QAQC_ISSUE_ROLES, 'ncr')).toBe(false);
  });

  it('always admits company and super admins, for every record type and action', () => {
    for (const role of QAQC_ADMIN_ROLES) {
      for (const kind of QAQC_RECORD_TYPES) {
        for (const map of [QAQC_ISSUE_ROLES, QAQC_RESPOND_ROLES, QAQC_CONFIRM_ROLES_BY_KIND]) {
          expect(qaqcRoleAllowed(role, map, kind)).toBe(true);
        }
      }
    }
  });

  it('NCR/SOR: QA/QC raises and confirms, construction responds but can neither raise nor confirm', () => {
    for (const kind of ['ncr', 'sor'] as const) {
      expect(qaqcRoleAllowed('qa_qc_manager', QAQC_ISSUE_ROLES, kind)).toBe(true);
      expect(qaqcRoleAllowed('qa_qc_manager', QAQC_CONFIRM_ROLES_BY_KIND, kind)).toBe(true);
      expect(qaqcRoleAllowed('construction_manager', QAQC_ISSUE_ROLES, kind)).toBe(false);
      expect(qaqcRoleAllowed('construction_manager', QAQC_RESPOND_ROLES, kind)).toBe(true);
      expect(qaqcRoleAllowed('construction_manager', QAQC_CONFIRM_ROLES_BY_KIND, kind)).toBe(false);
      // A supervision inspector has no part in NCRs/SORs.
      expect(qaqcRoleAllowed('resident_engineer', QAQC_RESPOND_ROLES, kind)).toBe(false);
    }
  });

  it('WIR/MIR: construction requests; QA/QC and supervision inspectors respond and confirm', () => {
    for (const kind of ['wir', 'mir'] as const) {
      expect(qaqcRoleAllowed('construction_manager', QAQC_ISSUE_ROLES, kind)).toBe(true);
      expect(qaqcRoleAllowed('project_manager', QAQC_ISSUE_ROLES, kind)).toBe(kind === 'mir');
      expect(qaqcRoleAllowed('project_director', QAQC_ISSUE_ROLES, kind)).toBe(kind === 'mir');
      expect(qaqcRoleAllowed('project_engineer', QAQC_ISSUE_ROLES, kind)).toBe(kind === 'wir');
      expect(qaqcRoleAllowed('qaqc_engineer', QAQC_ISSUE_ROLES, kind)).toBe(false);
      expect(qaqcRoleAllowed('civil_site_inspector', QAQC_RESPOND_ROLES, kind)).toBe(true);
      expect(qaqcRoleAllowed('civil_site_inspector', QAQC_CONFIRM_ROLES_BY_KIND, kind)).toBe(true);
      expect(qaqcRoleAllowed('project_manager', QAQC_CONFIRM_ROLES_BY_KIND, kind)).toBe(false);
    }
  });

  it('subcontractor staff respond to NCR/SORs but never confirm or raise anything', () => {
    expect(SUBCONTRACTOR_COMPANY_ROLES.length).toBeGreaterThan(0);
    for (const role of SUBCONTRACTOR_COMPANY_ROLES) {
      expect(qaqcRoleAllowed(role, QAQC_RESPOND_ROLES, 'ncr')).toBe(true);
      expect(qaqcRoleAllowed(role, QAQC_RESPOND_ROLES, 'sor')).toBe(true);
      for (const kind of QAQC_RECORD_TYPES) {
        expect(qaqcRoleAllowed(role, QAQC_CONFIRM_ROLES_BY_KIND, kind)).toBe(false);
        expect(qaqcRoleAllowed(role, QAQC_ISSUE_ROLES, kind)).toBe(false);
      }
    }
  });

  it('refuses roles outside every list (e.g. a quantity surveyor)', () => {
    for (const kind of QAQC_RECORD_TYPES) {
      expect(qaqcRoleAllowed('quantity_surveyor', QAQC_ISSUE_ROLES, kind)).toBe(false);
      expect(qaqcRoleAllowed('quantity_surveyor', QAQC_RESPOND_ROLES, kind)).toBe(false);
    }
  });
});

describe('QA/QC route pre-filter unions', () => {
  it('issue-or-respond holds exactly every issue and respond role plus admins, without duplicates', () => {
    const expected = new Set([
      ...QAQC_TEAM_ROLES, ...QAQC_CONSTRUCTION_ROLES, ...QAQC_ISSUE_ROLES.wir, ...SUBCONTRACTOR_COMPANY_ROLES, ...SUPERVISION_INSPECTION_ROLES, ...QAQC_ADMIN_ROLES,
    ]);
    expect(new Set(QAQC_ISSUE_OR_RESPOND_ROLES)).toEqual(expected);
    expect(QAQC_ISSUE_OR_RESPOND_ROLES).toHaveLength(expected.size);
  });

  it('any-confirm holds QA/QC, supervision inspectors and admins only', () => {
    const expected = new Set([...QAQC_TEAM_ROLES, ...SUPERVISION_INSPECTION_ROLES, ...QAQC_ADMIN_ROLES]);
    expect(new Set(QAQC_ANY_CONFIRM_ROLES)).toEqual(expected);
    for (const r of QAQC_CONSTRUCTION_ROLES) expect(QAQC_ANY_CONFIRM_ROLES).not.toContain(r);
  });

  it('every record type has an entry in each action map', () => {
    for (const map of [QAQC_ISSUE_ROLES, QAQC_RESPOND_ROLES, QAQC_CONFIRM_ROLES_BY_KIND]) {
      expect(Object.keys(map).sort()).toEqual([...QAQC_RECORD_TYPES].sort());
    }
  });
});
