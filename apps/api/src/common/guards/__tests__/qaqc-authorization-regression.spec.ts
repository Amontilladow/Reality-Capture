// QAQC NCR/SOR/WIR/MIR brief §2: create/respond/confirm/attachment/capture
// routes must be gated by an EXPLICIT role list (@RequireExactRoles), never
// @Roles()'s minimum-weight threshold; see exact-roles.guard.ts's own
// comment for why @Roles('qa_qc_manager') would incorrectly also admit
// every higher-weight role. Same reflection-based convention as phase6-
// authorization-regression.spec.ts: reads the real NestJS route metadata
// directly, so this fails if a decorator is ever accidentally swapped or
// removed, without needing a running HTTP server or database.
//
// NCR/SOR and WIR/MIR swap issuer/responder roles (see qaqc.service.ts's
// own comment), which can't be expressed as a single static role list per
// route since one route serves all four types; so create/respond carry
// the BROADENED union here (a coarse pre-filter against bim_manager,
// commercial_manager, consultant, client_representative, etc.), and the
// exact-for-this-type enforcement is asserted separately in
// qaqc.service.spec.ts's 'create'/'respond' describe blocks, which test the
// real per-type ForbiddenException. confirm's role set never varies by
// type, so it stays the sole narrow, unbroadened gate.
//
// Owner's org-category RBAC sprint: 'qaqc_team_member' (the new, generic
// QAQC Team individual-contributor placeholder role; see COMPANY_ROLES in
// user.types.ts) was added to both lists so this module (named for its
// own category in the owner's matrix) isn't silently inaccessible to it.
import 'reflect-metadata';
import { EXACT_ROLES_KEY } from '../../decorators/require-exact-roles.decorator';
import { QaqcController } from '../../../modules/qaqc/qaqc.controller';
import { SUBCONTRACTOR_COMPANY_ROLES } from '@engineeringos/types';

function exactRolesOn(methodName: string): string[] | undefined {
  return Reflect.getMetadata(EXACT_ROLES_KEY, Object.getOwnPropertyDescriptor(QaqcController.prototype, methodName)!.value);
}

// Written out by hand on purpose: a change to who may act on QA/QC records
// has to change this list too.
const EXPECTED_ISSUE_OR_RESPOND = [
  'qa_qc_manager', 'senior_qaqc_engineer', 'qaqc_engineer', 'qaqc_inspector', 'qaqc_team_member',
  'construction_manager', 'project_manager', 'project_director', 'technical_director', 'engineering_manager',
  // Raise WIRs.
  'project_engineer', 'senior_project_engineer',
  'senior_resident_engineer', 'resident_engineer', 'senior_supervision_civil_engineer', 'supervision_civil_engineer',
  'senior_supervision_mechanical_engineer', 'supervision_mechanical_engineer', 'senior_supervision_electrical_engineer',
  'supervision_electrical_engineer', 'senior_supervision_qaqc_engineer', 'supervision_qaqc_engineer',
  'civil_site_inspector', 'mep_site_inspector', 'company_admin', 'super_admin',
  // Subcontractor staff close NCR/SORs addressed to their company.
  ...SUBCONTRACTOR_COMPANY_ROLES,
];
const EXPECTED_CONFIRM = [
  'qa_qc_manager', 'senior_qaqc_engineer', 'qaqc_engineer', 'qaqc_inspector', 'qaqc_team_member',
  'senior_resident_engineer', 'resident_engineer', 'senior_supervision_civil_engineer', 'supervision_civil_engineer',
  'senior_supervision_mechanical_engineer', 'supervision_mechanical_engineer', 'senior_supervision_electrical_engineer',
  'supervision_electrical_engineer', 'senior_supervision_qaqc_engineer', 'supervision_qaqc_engineer',
  'civil_site_inspector', 'mep_site_inspector', 'company_admin', 'super_admin',
];

describe('QAQC authorization: explicit role lists, not weight thresholds', () => {
  it.each(['create', 'respond'])(
    'QaqcController.%s -- broadened to the union of QAQC + construction-team roles (per-type precision lives in QaqcService)',
    (method) => {
      const roles = exactRolesOn(method);
      expect([...(roles ?? [])].sort()).toEqual([...EXPECTED_ISSUE_OR_RESPOND].sort());
      // Still excludes roles that can never create/respond to ANY QAQC
      // record type, regardless of weight.
      expect(roles).not.toContain('bim_manager');
      expect(roles).not.toContain('commercial_manager');
      expect(roles).not.toContain('consultant');
      expect(roles).not.toContain('client_representative');
      // Engineering disciplines only view QA/QC records (category matrix).
      expect(roles).not.toContain('architect');
      expect(roles).not.toContain('mechanical_engineer');
    },
  );

  it('confirm (POST /qaqc/:id/confirm) -- QAQC-in-charge + admin override ONLY, for every record type, narrower than respond', () => {
    const roles = exactRolesOn('confirm');
    expect([...(roles ?? [])].sort()).toEqual([...EXPECTED_CONFIRM].sort());
    // The whole point of the two-step close: none of the respond-step roles
    // can also confirm, even though they sit between qa_qc_manager and the
    // admins in COMPANY_ROLE_WEIGHT.
    expect(roles).not.toContain('construction_manager');
    expect(roles).not.toContain('project_manager');
    expect(roles).not.toContain('technical_director');
    expect(roles).not.toContain('engineering_manager');
    expect(roles).not.toContain('project_director');
    // Subcontractors close NCR/SORs but never confirm a closure.
    for (const r of SUBCONTRACTOR_COMPANY_ROLES) expect(roles).not.toContain(r);
  });

  it.each(['getAttachmentUploadUrl', 'addAttachment', 'deleteAttachment', 'addCapture'])(
    'QaqcController.%s -- attachment/photo management shares the union of issue+respond roles',
    (method) => {
      expect([...exactRolesOn(method)!].sort()).toEqual([...EXPECTED_ISSUE_OR_RESPOND].sort());
    },
  );

  it.each(['findAll', 'findOne', 'getSummary', 'downloadPdf', 'getAttachments', 'getCaptures'])(
    'QaqcController.%s -- read routes carry no role restriction at all',
    (method) => {
      expect(exactRolesOn(method)).toBeUndefined();
    },
  );
});
