
export type IssueType = 'defect' | 'punch_item' | 'rfi' | 'coordination_clash' | 'safety_observation' | 'quality_hold' | 'inspection_point' | 'general';
export type IssuePriority = 'critical' | 'high' | 'medium' | 'low';
export type IssueStatus = 'open' | 'assigned' | 'in_progress' | 'resolved' | 'under_review' | 'closed' | 'void' | 'waiting_for_information' | 'reopened' | 'pending_verification';

// Every IssueStatus once, in the order lists show them. Typed as a Record so
// adding a status to IssueStatus fails to compile until it is listed here.
const ISSUE_STATUS_ORDER: Record<IssueStatus, true> = {
  open: true, assigned: true, in_progress: true, under_review: true, pending_verification: true,
  waiting_for_information: true, resolved: true, closed: true, reopened: true, void: true,
};
export const ISSUE_STATUSES = Object.keys(ISSUE_STATUS_ORDER) as IssueStatus[];

// Distinct from IssueType above (defect/rfi/coordination_clash/etc, which
// existed already): this is a separate classification axis added by the
// issue-tracker reconciliation (ticket 2a).
export type IssueDiscipline = 'MEP' | 'ARC' | 'STR' | 'CIV' | 'ELE' | 'INFRA' | 'LANDSCAPE' | 'OTHER';
export type IssueCategory =
  | 'design_issue' | 'bim_modeling_issue' | 'coordination_issue' | 'clash_detection'
  | 'constructability_issue' | 'shop_drawing_issue' | 'site_issue' | 'rfi'
  | 'client_comment' | 'consultant_comment' | 'other';

export interface Issue {
  id: string;
  companyId: string;
  projectId: string;
  buildingId?: string;
  levelId?: string;
  locationId?: string;
  elementId?: string;
  issueType: IssueType;
  issueNumber?: string;
  title: string;
  description?: string;
  priority: IssuePriority;
  discipline: IssueDiscipline;
  category?: IssueCategory;
  trade?: string;
  specificationRef?: string;
  status: IssueStatus;
  assignedTo?: string;
  responsibleCompany?: string;
  deadline?: string;
  closedAt?: string;
  closedBy?: string;
  captureId?: string;
  drawingId?: string;
  posXNorm?: number;
  posYNorm?: number;
  hotspotYaw?: number;
  hotspotPitch?: number;
  modelId?: string;
  cameraPosX?: number;
  cameraPosY?: number;
  cameraPosZ?: number;
  cameraTargetX?: number;
  cameraTargetY?: number;
  cameraTargetZ?: number;
  screenshotStorageKey?: string;
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssueActivity {
  id: string;
  issueId: string;
  companyId: string;
  activityType: 'comment' | 'status_change' | 'capture_added' | 'assigned' | 'closed'
    | 'forward' | 'reopened' | 'auto_warning' | 'manual_warning' | 'status_force' | 'reminder'
    | 'first_opened' | 'corrective_action' | 'verified_resolved' | 'verification_rejected';
  content?: string;
  fromValue?: string;
  toValue?: string;
  captureId?: string;
  // File-attachment fields (ticket 2b / migration 022): always present
  // together on an attachment-carrying activity row, all three null on a
  // plain comment/status-change row.
  attachmentUrl?: string;
  attachmentName?: string;
  // BIGINT in Postgres: node-postgres returns BIGINT columns as strings
  // (to avoid precision loss outside the JS safe-integer range), so this
  // is a string over the wire despite being a byte count.
  attachmentSizeBytes?: number | string;
  // Presigned read URL (~1hr expiry), resolved server-side from
  // attachmentUrl's raw storage key; present only on activities that
  // actually have an attachment (absent, never null, otherwise).
  // attachmentUrl itself stays a raw storage key, not directly usable.
  attachmentReadUrl?: string;
  performedBy: string;
  createdAt: string;
}

// Log row for a sent reminder (issue_reminders table, migration 022).
export interface IssueReminder {
  id: string;
  companyId: string;
  projectId: string;
  issueId?: string;
  sentBy: string;
  sentTo?: string;
  message: string;
  createdAt: string;
}

// Who may close an issue operationally (the Close action, which needs evidence). Distinct from RESOLVED,
// which only the issue's original creator may confirm. Mapped by role, never by name. Roles that already
// closed via weight (super_admin, company_admin, technical_director, engineering_manager) or the QA/QC
// category keep doing so in IssuesService.isPermittedApprover(); this list adds the engineering roles the
// owner named (head of engineering, technical manager, BIM manager/coordinators, civil, architectural,
// MEP and materials engineers).
export const ISSUE_OPERATIONAL_CLOSE_ROLES: readonly string[] = [
  'engineering_manager', 'technical_director', 'technical_manager',
  'bim_manager', 'bim_lead', 'bim_coordinator', 'civil_bim_coordinator', 'mep_coordinator',
  'architect', 'senior_architect',
  'civil_engineer', 'senior_civil_engineer', 'structural_engineer', 'senior_structural_engineer',
  'geotechnical_engineer', 'senior_geotechnical_engineer',
  'mechanical_engineer', 'senior_mechanical_engineer', 'electrical_engineer', 'senior_electrical_engineer',
  'plumbing_engineer', 'senior_plumbing_engineer', 'fire_fighting_engineer', 'senior_fire_fighting_engineer',
  'materials_engineer', 'senior_materials_engineer',
];

// Statuses in which the work is finished or voided: no forwarding, submitting or verifying any more.
export const ISSUE_FINAL_STATUSES: readonly IssueStatus[] = ['resolved', 'closed', 'void'];

/** The four priority levels used by issues, RFIs, snags, QA/QC records and submittals. */
export const PRIORITY_LEVELS = ['critical', 'high', 'medium', 'low'] as const;
export type PriorityLevel = typeof PRIORITY_LEVELS[number];

/** True for resolved, closed and void: the work is finished or voided. */
export function isFinalIssueStatus(status: string | null | undefined): boolean {
  return (ISSUE_FINAL_STATUSES as readonly string[]).includes(status ?? '');
}

// What the signed-in viewer may do with one issue right now, computed server-side and returned with the issue
// so the screen never shows a button the API would refuse.
export interface IssueViewerActions {
  canSubmit: boolean;     // assignee (or a closure role) may submit the corrective action for verification
  canVerify: boolean;     // original creator only, while pending verification: Resolve or Reopen
  canForward: boolean;
  canClose: boolean;      // operational close (needs evidence)
  isAssignee: boolean;
  isCreator: boolean;
}

// Display labels, shared by the web app and the API's PDF/XLS exports.
export const ISSUE_TYPES: readonly IssueType[] = [
  'defect', 'punch_item', 'rfi', 'coordination_clash',
  'safety_observation', 'quality_hold', 'inspection_point', 'general',
];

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

// issue_discipline_enum (migration 021).
export const ISSUE_DISCIPLINES: readonly IssueDiscipline[] = ['MEP', 'ARC', 'STR', 'CIV', 'ELE', 'INFRA', 'LANDSCAPE', 'OTHER'];

export const ISSUE_DISCIPLINE_LABELS: Record<IssueDiscipline, string> = {
  MEP: 'MEP',
  ARC: 'Architectural',
  STR: 'Structural',
  CIV: 'Civil',
  ELE: 'Electrical',
  INFRA: 'Infrastructure',
  LANDSCAPE: 'Landscape',
  OTHER: 'Other',
};

// issue_category_enum (migration 021): a separate axis from IssueType; an issue has both.
export const ISSUE_CATEGORIES: readonly IssueCategory[] = [
  'design_issue', 'bim_modeling_issue', 'coordination_issue', 'clash_detection',
  'constructability_issue', 'shop_drawing_issue', 'site_issue', 'rfi',
  'client_comment', 'consultant_comment', 'other',
];

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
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

/** A row of the issue list: the issue plus the names joined for display. */
export interface IssueListItem extends Issue {
  createdByName?: string;
  assignedToName?: string;
  assignedToAvatar?: string;
  locationName?: string;
  buildingName?: string;
  levelName?: string;
}

/** One issue as the detail page receives it. */
export interface IssueDetailItem extends IssueListItem {
  viewerActions?: IssueViewerActions;
  elementType?: string;
  elementName?: string;
  elementGuid?: string;
  elementModelId?: string;
  screenshotUrl?: string;
}

/** Per-project issue counts (GET /projects/:projectId/issues/summary). */
export interface IssueSummary {
  total: number;
  open: number;
  // Not yet resolved, closed or void (the Issues list's Open view).
  active?: number;
  inProgress: number;
  resolved: number;
  closed: number;
  critical: number;
  overdue: number;
  createdThisWeek: number;
  closedThisWeek: number;
}

/** One person's figures on the manager dashboard: issues they raised, and issues assigned to them by state. */
export interface IssueDashboardPerson {
  userId: string;
  name: string;
  raised: number;
  open: number;
  inProgress: number;
  resolved: number;
  closed: number;
  overdue: number;
  /** Mean days from creation to close over their closed issues, or null when none is closed. */
  avgCloseDays: number | null;
}

/** Manager dashboard counts over every issue in the project (GET /projects/:projectId/issues/dashboard). */
export interface IssueDashboard {
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
  people: IssueDashboardPerson[];
}
