import { SUBCONTRACTOR_COMPANY_ROLES, type CompanyRole } from './user.types';

// Who may issue, respond to and confirm each QA/QC record type: one source
// for the API (QaqcController pre-filter + QaqcService per-type checks) and
// the web app (which buttons to show).
//
//   NCR/SOR: the contractor's QA/QC raises it (an NCR may also be raised by the Engineering Manager), the construction team
//            responds (fixes it), the contractor's QA/QC confirms.
//   WIR/MIR: the construction team requests the inspection; the
//            contractor's QA/QC or the supervision consultant (resident
//            engineer, supervision engineers, site inspectors) responds
//            (inspects) and confirms. A person can never confirm their own
//            response (QaqcService).
// Admins (company_admin, super_admin) may always act.

export const QAQC_RECORD_TYPES = ['ncr', 'sor', 'wir', 'mir'] as const;
export type QaqcRecordType = typeof QAQC_RECORD_TYPES[number];

export const QAQC_TEAM_ROLES: readonly CompanyRole[] = [
  'qa_qc_manager', 'senior_qaqc_engineer', 'qaqc_engineer', 'qaqc_inspector', 'qaqc_team_member',
];

export const QAQC_CONSTRUCTION_ROLES: readonly CompanyRole[] = [
  'construction_manager', 'project_manager', 'project_director', 'technical_director', 'engineering_manager',
];

// Supervision consultant members who carry out and sign off inspections.
// Planning, HSE, sustainability and the document controller do not.
export const SUPERVISION_INSPECTION_ROLES: readonly CompanyRole[] = [
  'senior_resident_engineer', 'resident_engineer',
  'senior_supervision_civil_engineer', 'supervision_civil_engineer',
  'senior_supervision_mechanical_engineer', 'supervision_mechanical_engineer',
  'senior_supervision_electrical_engineer', 'supervision_electrical_engineer',
  'senior_supervision_qaqc_engineer', 'supervision_qaqc_engineer',
  'civil_site_inspector', 'mep_site_inspector',
];

export const QAQC_ADMIN_ROLES: readonly CompanyRole[] = ['company_admin', 'super_admin'];

// Who requests an inspection (WIR) or a material approval (MIR): not the Project Manager or Project Director (owner,
// 31 Dec 2026).
const QAQC_REQUEST_ROLES: readonly CompanyRole[] =
  ['construction_manager', 'project_engineer', 'senior_project_engineer', 'technical_director', 'engineering_manager'];

export const QAQC_ISSUE_ROLES: Record<QaqcRecordType, readonly CompanyRole[]> = {
  ncr: [...QAQC_TEAM_ROLES, 'engineering_manager'],
  sor: QAQC_TEAM_ROLES,
  wir: QAQC_REQUEST_ROLES,
  mir: QAQC_REQUEST_ROLES,
};

// Subcontractor staff close (respond to) NCR/SORs addressed to their own
// company; which records those are is enforced by SubcontractorRfiAccessGuard
// and QaqcService. They never confirm: only the contractor's QA/QC does.
export const QAQC_RESPOND_ROLES: Record<QaqcRecordType, readonly CompanyRole[]> = {
  ncr: [...QAQC_CONSTRUCTION_ROLES, ...SUBCONTRACTOR_COMPANY_ROLES],
  sor: [...QAQC_CONSTRUCTION_ROLES, ...SUBCONTRACTOR_COMPANY_ROLES],
  wir: [...QAQC_TEAM_ROLES, ...SUPERVISION_INSPECTION_ROLES],
  mir: [...QAQC_TEAM_ROLES, ...SUPERVISION_INSPECTION_ROLES],
};

export const QAQC_CONFIRM_ROLES_BY_KIND: Record<QaqcRecordType, readonly CompanyRole[]> = {
  ncr: QAQC_TEAM_ROLES,
  sor: QAQC_TEAM_ROLES,
  wir: [...QAQC_TEAM_ROLES, ...SUPERVISION_INSPECTION_ROLES],
  mir: [...QAQC_TEAM_ROLES, ...SUPERVISION_INSPECTION_ROLES],
};

export function qaqcRoleAllowed(
  role: string | undefined, map: Record<QaqcRecordType, readonly CompanyRole[]>, kind: QaqcRecordType,
): boolean {
  if (!role) return false;
  return (QAQC_ADMIN_ROLES as readonly string[]).includes(role) || (map[kind] as readonly string[]).includes(role);
}

function unionOf(...maps: Record<QaqcRecordType, readonly CompanyRole[]>[]): CompanyRole[] {
  const set = new Set<CompanyRole>();
  for (const m of maps) for (const k of Object.keys(m) as QaqcRecordType[]) m[k].forEach((r) => set.add(r));
  QAQC_ADMIN_ROLES.forEach((r) => set.add(r));
  return [...set];
}

// Route pre-filters: everyone valid for SOME record type; the per-type check
// happens once the record type is known.
export const QAQC_ISSUE_OR_RESPOND_ROLES: readonly CompanyRole[] = unionOf(QAQC_ISSUE_ROLES, QAQC_RESPOND_ROLES);
export const QAQC_ANY_CONFIRM_ROLES: readonly CompanyRole[] = unionOf(QAQC_CONFIRM_ROLES_BY_KIND);
