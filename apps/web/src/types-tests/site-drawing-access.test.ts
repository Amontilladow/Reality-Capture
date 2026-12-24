import { describe, it, expect } from 'vitest';
import {
  DRAWING_DELETE_COMPANY_ROLES,
  BUILDING_DELETE_COMPANY_ROLES,
  TOOLBOX_TEAM_COMPANY_ROLES,
  canDeleteDrawingByRole,
  canDownloadDrawingPdfByRole,
  canEditDrawingDetailsByRole,
  parseDisciplineFromDrawingNumber,
  canUseToolboxByRole,
  canDeleteBuildingByRole,
} from '../../../../packages/types/src/site-drawing-access';
import { COMPANY_ROLES, getOrgCategory, type CompanyRole } from '../../../../packages/types/src/user.types';

describe('drawing role rules', () => {
  it('only the technical coordinator gets the extra drawing-delete right', () => {
    expect(DRAWING_DELETE_COMPANY_ROLES).toEqual(['technical_coordinator']);
    expect(canDeleteDrawingByRole('technical_coordinator')).toBe(true);
    expect(canDeleteDrawingByRole('super_admin')).toBe(false);
    expect(canDeleteDrawingByRole('project_manager')).toBe(false);
  });

  it('PDF download: admins, technical coordinator/manager and the whole construction team', () => {
    for (const r of ['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager'] as CompanyRole[]) {
      expect(canDownloadDrawingPdfByRole(r)).toBe(true);
    }
    for (const r of COMPANY_ROLES) {
      if (getOrgCategory(r) === 'construction_team') expect(canDownloadDrawingPdfByRole(r)).toBe(true);
    }
    expect(canDownloadDrawingPdfByRole('quantity_surveyor')).toBe(false);
    expect(canDownloadDrawingPdfByRole('qa_qc_manager')).toBe(false);
  });

  it('editing drawing details follows the PDF download rule for every role', () => {
    for (const r of COMPANY_ROLES) expect(canEditDrawingDetailsByRole(r)).toBe(canDownloadDrawingPdfByRole(r));
  });
});

describe('parseDisciplineFromDrawingNumber', () => {
  it('reads the segment after SD, upper-cased', () => {
    expect(parseDisciplineFromDrawingNumber('P0059-K00555-M4C-XXXX-XX-SD-CW-000004')).toBe('CW');
    expect(parseDisciplineFromDrawingNumber('P0059-K00555-M4C-RV06-00-SD-ST-000001')).toBe('ST');
    expect(parseDisciplineFromDrawingNumber('  p1-sd-mep-01 ')).toBe('MEP');
    expect(parseDisciplineFromDrawingNumber('SD-EL')).toBe('EL');
  });

  it('never guesses: no SD segment, a malformed code or an empty value gives undefined', () => {
    expect(parseDisciplineFromDrawingNumber('P0059-K00555-M4C-XXXX-XX-DD-CW-000004')).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber('P0059-SD-C-0001')).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber('P0059-SD-ABCD-0001')).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber('P0059-XSD-CW-0001')).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber('')).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber(null)).toBeUndefined();
    expect(parseDisciplineFromDrawingNumber(undefined)).toBeUndefined();
  });
});

describe('building delete and toolbox', () => {
  it('the toolbox covers the building-delete team plus the Architectural and Civil BIM Coordinators', () => {
    expect(TOOLBOX_TEAM_COMPANY_ROLES).toEqual([...BUILDING_DELETE_COMPANY_ROLES, 'architectural_bim_coordinator', 'civil_bim_coordinator']);
    for (const r of ['architectural_bim_coordinator', 'civil_bim_coordinator'] as const) {
      expect(canUseToolboxByRole(r)).toBe(true);
      expect(canDeleteBuildingByRole(r)).toBe(false);
    }
    for (const r of BUILDING_DELETE_COMPANY_ROLES) {
      expect(canDeleteBuildingByRole(r)).toBe(true);
      expect(canUseToolboxByRole(r)).toBe(true);
    }
    expect(canDeleteBuildingByRole('company_admin')).toBe(false);
    expect(canDeleteBuildingByRole('project_manager')).toBe(false);
  });

  it('canUseToolboxByRole tolerates unknown, empty and missing roles', () => {
    expect(canUseToolboxByRole('bim_manager')).toBe(true);
    expect(canUseToolboxByRole('not_a_role')).toBe(false);
    expect(canUseToolboxByRole(null)).toBe(false);
    expect(canUseToolboxByRole(undefined)).toBe(false);
    expect(canUseToolboxByRole('company_admin')).toBe(false);
  });
});
