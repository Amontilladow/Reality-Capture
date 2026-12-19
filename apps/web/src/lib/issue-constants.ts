import { COMPANY_ROLE_WEIGHT } from '@engineeringos/types';
import type { IssueStatus, IssuePriority, IssueType, IssueDiscipline, IssueCategory, CompanyRole, OrgCategory, ProjectRole, ProjectPermission } from '@engineeringos/types';
import { TONE_CLASS, ISSUE_STATUS_TONE, ISSUE_PRIORITY_TONE } from './status-tone';

export const PROJECT_PERMISSION_LABELS: Record<ProjectPermission, string> = {
  manage_team: 'Manage team',
  manage_issues: 'Manage issues',
  manage_project_records: 'Manage RFIs/submittals/transmittals/QA/snagging',
  manage_rfis: 'Review & respond to RFIs',
  approve_rfis: 'Approve RFI reviews (PMC/client sign-off only)',
  verify_snag_items: 'Verify fixed snag items (sign-off only)',
  raise_rfis: 'Raise RFIs and attach files to your own (subcontractors hold this automatically)',
};

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  project_lead: 'Project Lead',
  site_engineer: 'Site Engineer',
  surveyor: 'Surveyor',
  document_controller: 'Document Controller',
  capture_operator: 'Capture Operator',
  viewer: 'Viewer',
  // Outside subcontractor-company login, restricted to this project's RFI
  // module only; see SubcontractorRfiAccessGuard.
  subcontractor: 'Subcontractor',
};

// Main categories (teams) shown above the role in the role pickers; each
// role's category comes from COMPANY_ROLE_TO_ORG_CATEGORY in @engineeringos/types.
export const ORG_CATEGORY_LABELS: Record<OrgCategory, string> = {
  management: 'Management',
  engineering_manager: 'Engineering Management',
  construction_team: 'Construction Team',
  engineering_team: 'Engineering Team',
  qaqc_team: 'QA/QC Team',
  document_control: 'Document Control',
  view_only: 'Client / Employer',
  consultant_reviewer: 'Consultant reviewer',
  subcontractor: 'Subcontractor',
};

export const COMPANY_ROLE_LABELS: Record<CompanyRole, string> = {
  super_admin: 'Super Admin',
  company_admin: 'Company Admin',
  technical_director: 'Technical Director (old title)',
  engineering_manager: 'Engineering Manager',
  bim_manager: 'BIM Manager',
  project_manager: 'Project Manager',
  construction_manager: 'Construction Manager',
  qa_qc_manager: 'QA/QC Manager',
  commercial_manager: 'Commercial Manager',
  consultant: 'Consultant (old title)',
  client_representative: 'Client Representative',
  // CTO spec: restricted, site-facing role; full working access to Floor
  // Plans/Issues/Snagging only (SiteRoleRestrictionGuard), everywhere else
  // read-only.
  project_engineer: 'Project Engineer',
  // Org-category sprint additions; see ORG_CATEGORIES/getOrgCategory in
  // @engineeringos/types for what each maps to.
  chairman: 'Chairman',
  general_manager: 'General Manager',
  operations_manager: 'Operations Manager (old title)',
  project_document_controller: 'Project Document Controller',
  document_control_assistant: 'Document Control Assistant',
  engineering_team_member: 'Engineering Team Member (old title)',
  qaqc_team_member: 'QAQC Team Member (old title)',
  project_director: 'Project Director',
  architect: 'Architect',
  architectural_draftsman: 'Architectural Draftsman',
  architectural_bim_modeler: 'Architectural BIM Modeler',
  civil_engineer: 'Civil Engineer',
  structural_engineer: 'Structural Engineer',
  geotechnical_engineer: 'Geotechnical Engineer',
  land_surveyor: 'Land Surveyor',
  civil_draftsman: 'Civil / Structural Draftsman',
  civil_bim_modeler: 'Civil / Structural BIM Modeler',
  mechanical_engineer: 'Mechanical (HVAC) Engineer',
  electrical_engineer: 'Electrical Engineer',
  plumbing_engineer: 'Plumbing & Drainage Engineer',
  fire_fighting_engineer: 'Fire Fighting Engineer',
  mep_coordinator: 'MEP Coordinator',
  mep_draftsman: 'MEP Draftsman',
  mep_bim_modeler: 'MEP BIM Modeler',
  technical_manager: 'Technical Manager',
  bim_coordinator: 'BIM Coordinator',
  technical_coordinator: 'Technical Coordinator',
  architectural_bim_coordinator: 'Architectural BIM Coordinator',
  mechanical_engineer_general: 'Mechanical Engineer (General)',
  senior_mechanical_engineer_general: 'Sr. Mechanical Engineer (General)',
  materials_engineer: 'Materials Engineer',
  qaqc_engineer: 'QA/QC Engineer',
  qaqc_inspector: 'QA/QC Inspector',
  civil_operations_manager: 'Operations Manager – Civil',
  mep_operations_manager: 'Operations Manager – MEP',
  mep_general_manager: 'MEP General Manager',
  it_manager: 'IT Manager',
  civil_bim_coordinator: 'Civil BIM Coordinator',
  bim_lead: 'BIM Lead',
  project_admin: 'Project Admin',
  noc_engineer: 'NOC / Stakeholder Engineer',
  senior_architect: 'Sr. Architect',
  senior_civil_engineer: 'Sr. Civil Engineer',
  senior_structural_engineer: 'Sr. Structural Engineer',
  senior_geotechnical_engineer: 'Sr. Geotechnical Engineer',
  senior_mechanical_engineer: 'Sr. Mechanical (HVAC) Engineer',
  senior_electrical_engineer: 'Sr. Electrical Engineer',
  senior_plumbing_engineer: 'Sr. Plumbing & Drainage Engineer',
  senior_fire_fighting_engineer: 'Sr. Fire Fighting Engineer',
  senior_materials_engineer: 'Sr. Materials Engineer',
  senior_project_engineer: 'Sr. Project Engineer',
  senior_qaqc_engineer: 'Sr. QA/QC Engineer',
  senior_noc_engineer: 'Sr. NOC / Stakeholder Engineer',
  client_project_director: 'Client Project Director',
  client_project_manager: 'Client Project Manager',
  development_manager: 'Development Manager',
  senior_client_civil_engineer: 'Sr. Client Civil Engineer',
  client_civil_engineer: 'Client Civil Engineer',
  senior_client_mep_engineer: 'Sr. Client MEP Engineer',
  client_mep_engineer: 'Client MEP Engineer',
  client_contracts_manager: 'Client Contracts / Commercial Manager',
  client_document_controller: 'Client Document Controller',
  client_facility_manager: 'Client Facility Manager',
  pmc_project_director: 'PMC Project Director',
  pmc_project_manager: 'PMC Project Manager',
  senior_pmc_civil_engineer: 'Sr. PMC Civil Engineer',
  pmc_civil_engineer: 'PMC Civil Engineer',
  senior_pmc_mep_engineer: 'Sr. PMC MEP Engineer',
  pmc_mep_engineer: 'PMC MEP Engineer',
  senior_pmc_planning_engineer: 'Sr. PMC Planning Engineer',
  pmc_planning_engineer: 'PMC Planning Engineer',
  senior_pmc_qaqc_engineer: 'Sr. PMC QA/QC Engineer',
  pmc_qaqc_engineer: 'PMC QA/QC Engineer',
  pmc_cost_manager: 'PMC Cost Manager / Quantity Surveyor',
  pmc_contracts_manager: 'PMC Contracts Manager',
  pmc_hse_manager: 'PMC HSE Manager',
  pmc_document_controller: 'PMC Document Controller',
  ldc_design_director: 'LDC Design Director',
  ldc_design_manager: 'LDC Design Manager',
  senior_ldc_architect: 'Sr. LDC Architect',
  ldc_architect: 'LDC Architect',
  senior_ldc_structural_engineer: 'Sr. LDC Structural Engineer',
  ldc_structural_engineer: 'LDC Structural Engineer',
  senior_ldc_mechanical_engineer: 'Sr. LDC Mechanical Engineer',
  ldc_mechanical_engineer: 'LDC Mechanical Engineer',
  senior_ldc_electrical_engineer: 'Sr. LDC Electrical Engineer',
  ldc_electrical_engineer: 'LDC Electrical Engineer',
  ldc_bim_manager: 'LDC BIM Manager',
  ldc_document_controller: 'LDC Document Controller',
  planning_manager: 'Planning Manager',
  senior_planning_engineer: 'Sr. Planning Engineer',
  planning_engineer: 'Planning Engineer',
  client_planning_manager: 'Client Planning Manager',
  senior_client_planning_engineer: 'Sr. Client Planning Engineer',
  client_planning_engineer: 'Client Planning Engineer',
  pmc_planning_manager: 'PMC Planning Manager',
  ldc_planning_manager: 'LDC Planning Manager',
  senior_ldc_planning_engineer: 'Sr. LDC Planning Engineer',
  ldc_planning_engineer: 'LDC Planning Engineer',
  senior_resident_engineer: 'Sr. Resident Engineer',
  resident_engineer: 'Resident Engineer',
  senior_supervision_civil_engineer: 'Sr. Supervision Civil Engineer',
  supervision_civil_engineer: 'Supervision Civil Engineer',
  senior_supervision_mechanical_engineer: 'Sr. Supervision Mechanical Engineer',
  supervision_mechanical_engineer: 'Supervision Mechanical Engineer',
  senior_supervision_electrical_engineer: 'Sr. Supervision Electrical Engineer',
  supervision_electrical_engineer: 'Supervision Electrical Engineer',
  supervision_planning_manager: 'Supervision Planning Manager',
  senior_supervision_planning_engineer: 'Sr. Supervision Planning Engineer',
  supervision_planning_engineer: 'Supervision Planning Engineer',
  senior_supervision_qaqc_engineer: 'Sr. Supervision QA/QC Engineer',
  supervision_qaqc_engineer: 'Supervision QA/QC Engineer',
  senior_supervision_sustainability_engineer: 'Sr. Supervision Sustainability / Environmental Engineer',
  supervision_sustainability_engineer: 'Supervision Sustainability / Environmental Engineer',
  civil_site_inspector: 'Civil Site Inspector',
  mep_site_inspector: 'MEP Site Inspector',
  supervision_hse_officer: 'Supervision HSE Officer',
  supervision_document_controller: 'Supervision Document Controller',
  senior_sustainability_engineer: 'Sr. Sustainability / Environmental Engineer',
  sustainability_engineer: 'Sustainability / Environmental Engineer',
  senior_ldc_sustainability_engineer: 'Sr. LDC Sustainability / Environmental Engineer',
  ldc_sustainability_engineer: 'LDC Sustainability / Environmental Engineer',
  tp_design_manager: 'Third-Party Design Manager',
  senior_tp_structural_engineer: 'Sr. Third-Party Structural Engineer',
  cost_consultant_director: 'Cost Consultant Director',
  cost_manager: 'Cost Manager',
  senior_quantity_surveyor: 'Sr. Quantity Surveyor',
  quantity_surveyor: 'Quantity Surveyor',
  cost_consultant_planning_manager: 'Cost Consultant Planning Manager',
  senior_cost_consultant_planning_engineer: 'Sr. Cost Consultant Planning Engineer',
  cost_consultant_planning_engineer: 'Cost Consultant Planning Engineer',
  cost_consultant_document_controller: 'Cost Consultant Document Controller',
  sub_project_director: 'Subcontractor Project Director',
  sub_project_manager: 'Subcontractor Project Manager',
  sub_construction_manager: 'Subcontractor Construction Manager',
  sub_planning_manager: 'Subcontractor Planning Manager',
  sub_senior_planning_engineer: 'Sr. Subcontractor Planning Engineer',
  sub_planning_engineer: 'Subcontractor Planning Engineer',
  sub_senior_project_engineer: 'Sr. Subcontractor Project Engineer',
  sub_project_engineer: 'Subcontractor Project Engineer',
  sub_senior_noc_engineer: 'Sr. Subcontractor NOC / Stakeholder Engineer',
  sub_noc_engineer: 'Subcontractor NOC / Stakeholder Engineer',
  sub_senior_architect: 'Sr. Subcontractor Architect',
  sub_architect: 'Subcontractor Architect',
  sub_architectural_draftsman: 'Subcontractor Architectural Draftsman',
  sub_architectural_bim_modeler: 'Subcontractor Architectural BIM Modeler',
  sub_senior_civil_engineer: 'Sr. Subcontractor Civil Engineer',
  sub_civil_engineer: 'Subcontractor Civil Engineer',
  sub_senior_structural_engineer: 'Sr. Subcontractor Structural Engineer',
  sub_structural_engineer: 'Subcontractor Structural Engineer',
  sub_senior_geotechnical_engineer: 'Sr. Subcontractor Geotechnical Engineer',
  sub_geotechnical_engineer: 'Subcontractor Geotechnical Engineer',
  sub_land_surveyor: 'Subcontractor Land Surveyor',
  sub_civil_bim_coordinator: 'Subcontractor Civil BIM Coordinator',
  sub_civil_draftsman: 'Subcontractor Civil / Structural Draftsman',
  sub_civil_bim_modeler: 'Subcontractor Civil / Structural BIM Modeler',
  sub_senior_mechanical_engineer: 'Sr. Subcontractor Mechanical (HVAC) Engineer',
  sub_mechanical_engineer: 'Subcontractor Mechanical (HVAC) Engineer',
  sub_senior_electrical_engineer: 'Sr. Subcontractor Electrical Engineer',
  sub_electrical_engineer: 'Subcontractor Electrical Engineer',
  sub_senior_plumbing_engineer: 'Sr. Subcontractor Plumbing & Drainage Engineer',
  sub_plumbing_engineer: 'Subcontractor Plumbing & Drainage Engineer',
  sub_senior_fire_fighting_engineer: 'Sr. Subcontractor Fire Fighting Engineer',
  sub_fire_fighting_engineer: 'Subcontractor Fire Fighting Engineer',
  sub_mep_coordinator: 'Subcontractor MEP Coordinator',
  sub_mep_draftsman: 'Subcontractor MEP Draftsman',
  sub_mep_bim_modeler: 'Subcontractor MEP BIM Modeler',
  sub_technical_manager: 'Subcontractor Technical Manager',
  sub_bim_manager: 'Subcontractor BIM Manager',
  sub_bim_lead: 'Subcontractor BIM Lead',
  sub_bim_coordinator: 'Subcontractor BIM Coordinator',
  sub_senior_materials_engineer: 'Sr. Subcontractor Materials Engineer',
  sub_materials_engineer: 'Subcontractor Materials Engineer',
  sub_senior_sustainability_engineer: 'Sr. Subcontractor Sustainability / Environmental Engineer',
  sub_sustainability_engineer: 'Subcontractor Sustainability / Environmental Engineer',
  sub_qa_qc_manager: 'Subcontractor QA/QC Manager',
  sub_senior_qaqc_engineer: 'Sr. Subcontractor QA/QC Engineer',
  sub_qaqc_engineer: 'Subcontractor QA/QC Engineer',
  sub_qaqc_inspector: 'Subcontractor QA/QC Inspector',
  sub_project_document_controller: 'Subcontractor Project Document Controller',
  sub_project_admin: 'Subcontractor Project Admin',
  sub_document_control_assistant: 'Subcontractor Document Control Assistant',
  supplier_account_manager: 'Supplier Account Manager',
  senior_supplier_technical_engineer: 'Sr. Supplier Technical Engineer',
  supplier_technical_engineer: 'Supplier Technical Engineer',
  supplier_planning_manager: 'Supplier Planning Manager',
  senior_supplier_planning_engineer: 'Sr. Supplier Planning Engineer',
  supplier_planning_engineer: 'Supplier Planning Engineer',
  supplier_document_controller: 'Supplier Document Controller',
  tc_manager: 'T&C Manager',
  senior_tc_mechanical_engineer: 'Sr. T&C Mechanical Commissioning Engineer',
  tc_mechanical_engineer: 'T&C Mechanical Commissioning Engineer',
  senior_tc_electrical_engineer: 'Sr. T&C Electrical Commissioning Engineer',
  tc_electrical_engineer: 'T&C Electrical Commissioning Engineer',
  tc_planning_manager: 'T&C Planning Manager',
  senior_tc_planning_engineer: 'Sr. T&C Planning Engineer',
  tc_planning_engineer: 'T&C Planning Engineer',
  tc_document_controller: 'T&C Document Controller',
  lab_manager: 'Lab Manager',
  senior_lab_materials_engineer: 'Sr. Lab Materials Testing Engineer',
  lab_materials_engineer: 'Lab Materials Testing Engineer',
  lab_technician: 'Lab Technician',
  lab_planning_manager: 'Lab Planning Manager',
  senior_lab_planning_engineer: 'Sr. Lab Planning Engineer',
  lab_planning_engineer: 'Lab Planning Engineer',
  lab_document_controller: 'Lab Document Controller',
  authority_inspector: 'Authority Inspector',
  senior_authority_engineer: 'Sr. Authority Engineer',
  authority_engineer: 'Authority Engineer',
  hse_consultant_manager: 'HSE Consultant Manager',
  senior_hse_consultant_engineer: 'Sr. HSE Consultant Engineer',
  hse_consultant_engineer: 'HSE Consultant Engineer',
  hse_consultant_officer: 'HSE Consultant Officer',
  hse_consultant_planning_manager: 'HSE Consultant Planning Manager',
  senior_hse_consultant_planning_engineer: 'Sr. HSE Consultant Planning Engineer',
  hse_consultant_planning_engineer: 'HSE Consultant Planning Engineer',
  hse_consultant_document_controller: 'HSE Consultant Document Controller',
  fm_manager: 'Facility Management Manager',
  senior_fm_maintenance_engineer: 'Sr. FM Maintenance Engineer',
  fm_maintenance_engineer: 'FM Maintenance Engineer',
  fm_planning_manager: 'FM Planning Manager',
  senior_fm_planning_engineer: 'Sr. FM Planning Engineer',
  fm_planning_engineer: 'FM Planning Engineer',
  fm_document_controller: 'FM Document Controller',
};

export const ISSUE_STATUSES: IssueStatus[] = [
  'open', 'assigned', 'in_progress', 'under_review', 'pending_verification', 'waiting_for_information',
  'resolved', 'closed', 'reopened', 'void',
];
export const ISSUE_PRIORITIES: IssuePriority[] = ['critical', 'high', 'medium', 'low'];
export const ISSUE_TYPES: IssueType[] = [
  'defect', 'punch_item', 'rfi', 'coordination_clash',
  'safety_observation', 'quality_hold', 'inspection_point', 'general',
];

export const STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  under_review: 'Under review',
  pending_verification: 'Pending verification',
  waiting_for_information: 'Waiting for information',
  resolved: 'Resolved',
  closed: 'Closed',
  reopened: 'Reopened',
  void: 'Void',
};

// Derived from the shared tone system (lib/status-tone.ts) rather than its
// own colors, so an issue's status badge uses the exact same visual
// language as every other module's (RFI, Snagging, Submittals, ...).
export const STATUS_BADGE_CLASS: Record<IssueStatus, string> = Object.fromEntries(
  Object.entries(ISSUE_STATUS_TONE).map(([status, tone]) => [status, TONE_CLASS[tone]]),
) as Record<IssueStatus, string>;

export const PRIORITY_LABELS: Record<IssuePriority, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export const PRIORITY_BADGE_CLASS: Record<IssuePriority, string> = Object.fromEntries(
  Object.entries(ISSUE_PRIORITY_TONE).map(([priority, tone]) => [priority, TONE_CLASS[tone]]),
) as Record<IssuePriority, string>;

export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  defect: 'Defect',
  punch_item: 'Punch item',
  rfi: 'RFI',
  coordination_clash: 'Coordination clash',
  safety_observation: 'Safety observation',
  quality_hold: 'Quality hold',
  inspection_point: 'Inspection point',
  general: 'General',
};

// ── Discipline (issue_discipline_enum, migration 021) ──────────────────────
export const ISSUE_DISCIPLINES: IssueDiscipline[] = ['MEP', 'ARC', 'STR', 'CIV', 'ELE', 'INFRA', 'LANDSCAPE', 'OTHER'];

export const DISCIPLINE_LABELS: Record<IssueDiscipline, string> = {
  MEP: 'MEP',
  ARC: 'Architectural',
  STR: 'Structural',
  CIV: 'Civil',
  ELE: 'Electrical',
  INFRA: 'Infrastructure',
  LANDSCAPE: 'Landscape',
  OTHER: 'Other',
};

// ── Category (issue_category_enum, migration 021): distinct axis from
// IssueType above; both fields coexist on an issue. ───────────────────────
export const ISSUE_CATEGORIES: IssueCategory[] = [
  'design_issue', 'bim_modeling_issue', 'coordination_issue', 'clash_detection',
  'constructability_issue', 'shop_drawing_issue', 'site_issue', 'rfi',
  'client_comment', 'consultant_comment', 'other',
];

export const CATEGORY_LABELS: Record<IssueCategory, string> = {
  design_issue: 'Design issue',
  bim_modeling_issue: 'BIM Modeling Issue',
  coordination_issue: 'Coordination issue',
  clash_detection: 'Clash detection',
  constructability_issue: 'Constructability issue',
  shop_drawing_issue: 'Shop drawing issue',
  site_issue: 'Site issue',
  rfi: 'RFI',
  client_comment: 'Client comment',
  consultant_comment: 'Consultant comment',
  other: 'Other',
};

// Statuses a user can hand-pick from a "move to next stage" perspective;
// void is an admin/system state, not something surfaced as a normal action.
// Mirrors the reference tracker's linear progression; 'reopened' is
// deliberately excluded (it's a distinct terminal-ish state shown as its
// own badge, not a stepper stage; see IssueDetail.tsx).
export const ISSUE_STATUS_FLOW: IssueStatus[] = [
  'open', 'under_review', 'pending_verification', 'resolved', 'closed',
];

// Roles allowed to use the manager-only issue-tracker actions (dashboard,
// reminders, force-status, F5 close-out sign-off): mirrors the backend's
// @Roles('company_admin', 'engineering_manager') gate on those same
// endpoints (issues.controller.ts). That decorator is enforced by
// RolesGuard via a WEIGHT comparison (roles.guard.ts), not a literal list
// membership check, so it actually also passes technical_director (80)
// and super_admin (100): both outrank engineering_manager (70) already.
// A plain `=== 'company_admin' || === 'engineering_manager'` list here
// would silently disagree with the backend for those two roles (exactly
// the gap IssuesService.isPermittedApprover() was introduced to close on
// the backend side for F5's close()/bulkClose()), so this mirrors the
// weight comparison instead of the literal pair.
export const ISSUE_MANAGER_ROLES: CompanyRole[] = (Object.keys(COMPANY_ROLE_WEIGHT) as CompanyRole[])
  .filter((role) => COMPANY_ROLE_WEIGHT[role] >= COMPANY_ROLE_WEIGHT.engineering_manager);

export function isIssueManager(role: CompanyRole | undefined): boolean {
  return Boolean(role && COMPANY_ROLE_WEIGHT[role] >= COMPANY_ROLE_WEIGHT.engineering_manager);
}

// ── Deadlines are days, not instants ────────────────────────────────────
// The form picks a date. It used to be sent as midnight UTC of that day,
// so an issue due "today" was already overdue minutes after it was raised
// (user test 19 Dec 2026: an automatic "past its deadline" warning three
// minutes after creation). A deadline now means the END of the chosen day
// in the person's own time zone, and an older deadline stored as exactly
// midnight UTC is read as the end of that day too.
export function deadlineFromDateInput(date: string): string {
  // "YYYY-MM-DD" + a local time is parsed as local time by every browser.
  return new Date(`${date}T23:59:59`).toISOString();
}

export function deadlineInputValue(deadline?: string | null): string {
  if (!deadline) return '';
  const d = new Date(deadlineInstant(deadline));
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export function deadlineInstant(deadline: string): number {
  const at = new Date(deadline).getTime();
  // Legacy date-only deadline (exactly 00:00:00.000 UTC): due by the end of that day.
  return at % DAY_MS === 0 ? at + DAY_MS - 1000 : at;
}

export function isOverdue(deadline: string | undefined, status: IssueStatus): boolean {
  if (!deadline) return false;
  if (status === 'resolved' || status === 'closed' || status === 'void') return false;
  return deadlineInstant(deadline) < Date.now();
}

export function formatDeadline(deadline?: string): string {
  if (!deadline) return '—';
  return new Date(deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// ── Deadline "timer" state ──────────────────────────────────────────────
// Reference tracker's states: ok (>2 days left), warn (<=2 days left or
// same-day), overdue (past deadline), closed (issue no longer active).
// Pure function of (deadline, status) so it's trivially unit-testable and
// reusable between the list row and the detail-view badge.
export type DeadlineTimerState = 'ok' | 'warn' | 'overdue' | 'closed';

export interface DeadlineTimer {
  state: DeadlineTimerState;
  label: string;
}

export const TIMER_BADGE_CLASS: Record<DeadlineTimerState, string> = {
  ok: 'bg-ok/15 text-ok',
  warn: 'bg-warn/15 text-warn',
  overdue: 'bg-danger/20 text-danger',
  closed: 'bg-base-600 text-ink-500',
};

export function getDeadlineTimer(deadline: string | undefined, status: IssueStatus): DeadlineTimer {
  // A resolved issue is finished work too: it never shows as overdue
  // (user test 19 Dec: resolved issues showed red "Overdue 3d").
  if (status === 'resolved') {
    return { state: 'closed', label: 'Resolved' };
  }
  if (status === 'closed' || status === 'void') {
    return { state: 'closed', label: 'Closed' };
  }
  if (!deadline) {
    return { state: 'ok', label: 'No deadline' };
  }

  const diffMs = deadlineInstant(deadline) - Date.now();
  const diffHoursAbs = Math.abs(diffMs) / (1000 * 60 * 60);
  const days = Math.floor(diffHoursAbs / 24);
  const hours = Math.floor(diffHoursAbs % 24);

  if (diffMs < 0) {
    const label = days > 0 ? `Overdue ${days}d` : `Overdue ${Math.max(hours, 1)}h`;
    return { state: 'overdue', label };
  }

  // warn: <=2 days (48h) left, including same-day
  if (diffHoursAbs <= 48) {
    const label = days > 0 ? `${days}d ${hours}h` : `${Math.max(hours, 1)}h left`;
    return { state: 'warn', label };
  }

  return { state: 'ok', label: `${days}d ${hours}h` };
}

// Automatic warnings are stored against the issue's creator (the activity
// table needs a real user), but the system sent them, not that person
// (user test 19 Dec: warnings read as sent by the creator).
export function activityActor(type: string, performedByName?: string | null): string {
  if (type === 'auto_warning') return 'M4OS';
  return performedByName ?? 'Someone';
}
