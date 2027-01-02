// AMNEX by M4OS: construction health, safety and environment. Shared by the API and the web app.
import { getOrgCategory, isOutsideParty, SECTION_7_VIEW_ONLY_COMPANY_ROLES, type CompanyRole } from './user.types';

// ── Permissions ──────────────────────────────────────────────────────────────
// AMNEX is the main contractor's tool in this release: outside parties get nothing.
// report:       raise a hazard or observation, notify an incident (anyone on the project)
// record:       risk assessments, inspections, corrective actions, hazard editing (site supervision and HSE)
// investigate:  work an incident investigation (HSE team)
// manage:       approve, verify, close, reopen; templates, risk matrix, man-hours (HSE leads and project lead)
// confidential: names of persons involved and witnesses, and incident evidence files
export const AMNEX_CAPABILITIES = ['view', 'report', 'record', 'investigate', 'manage', 'confidential'] as const;
export type AmnexCapability = typeof AMNEX_CAPABILITIES[number];
export type AmnexAccess = Record<AmnexCapability, boolean>;

export const HSE_LEAD_ROLES: readonly CompanyRole[] = ['hse_manager', 'senior_hse_engineer'];
export const HSE_ROLES: readonly CompanyRole[] = [...HSE_LEAD_ROLES, 'hse_engineer', 'hse_officer'];

export function amnexAccess(input: {
  companyRole: CompanyRole;
  /** The person's role on this project, if they are a member of it. */
  projectRole?: string | null;
  /** Holds the 'manage_project_records' grant on this project. */
  managesRecords?: boolean;
}): AmnexAccess {
  const { companyRole: role, projectRole } = input;
  const none: AmnexAccess = { view: false, report: false, record: false, investigate: false, manage: false, confidential: false };
  if (isOutsideParty(role) || projectRole === 'subcontractor') return none;
  // Executive titles are view-only on registers; they may still report what they see on site.
  if (SECTION_7_VIEW_ONLY_COMPANY_ROLES.includes(role)) return { ...none, view: true, report: true };
  const admin = role === 'super_admin';
  const hse = HSE_ROLES.includes(role);
  const manage = admin || HSE_LEAD_ROLES.includes(role) || projectRole === 'project_lead' || !!input.managesRecords;
  const record = manage || hse || projectRole === 'site_engineer' || getOrgCategory(role) === 'construction_team';
  return { view: true, report: true, record, investigate: manage || hse, manage, confidential: admin || hse };
}

// ── Risk ─────────────────────────────────────────────────────────────────────
export const RISK_BANDS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskBand = typeof RISK_BANDS[number];

export interface RiskMatrix {
  likelihood: string[];
  severity: string[];
  /** Lowest score (likelihood × severity) of each band above low. */
  medium: number;
  high: number;
  critical: number;
}

export const DEFAULT_RISK_MATRIX: RiskMatrix = {
  likelihood: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  severity: ['Insignificant', 'Minor', 'Moderate', 'Major', 'Catastrophic'],
  medium: 5,
  high: 10,
  critical: 16,
};

export const riskScore = (likelihood: number, severity: number): number => likelihood * severity;

export function riskBand(score: number, matrix: RiskMatrix = DEFAULT_RISK_MATRIX): RiskBand {
  if (score >= matrix.critical) return 'critical';
  if (score >= matrix.high) return 'high';
  return score >= matrix.medium ? 'medium' : 'low';
}

export const CONTROL_LEVELS = ['elimination', 'substitution', 'engineering', 'administrative', 'ppe'] as const;
export type ControlLevel = typeof CONTROL_LEVELS[number];
export const CONTROL_LEVEL_LABELS: Record<ControlLevel, string> = {
  elimination: 'Elimination', substitution: 'Substitution', engineering: 'Engineering control',
  administrative: 'Administrative control', ppe: 'PPE',
};
export interface RiskControl { level: ControlLevel; description: string; owner?: string }

// ── Hazards ──────────────────────────────────────────────────────────────────
export const HAZARD_KINDS = ['hazard', 'observation'] as const;
export type HazardKind = typeof HAZARD_KINDS[number];
export const HAZARD_CATEGORIES = [
  'work_at_height', 'scaffolding', 'excavation', 'lifting', 'electrical', 'fire', 'confined_space', 'plant_vehicles',
  'temporary_works', 'housekeeping', 'ppe', 'chemicals', 'environment', 'welfare', 'other',
] as const;
export type HazardCategory = typeof HAZARD_CATEGORIES[number];
export const HAZARD_STATUSES = ['open', 'submitted', 'approved', 'closed'] as const;
export type HazardStatus = typeof HAZARD_STATUSES[number];

export interface AmnexHazard {
  id: string;
  reference: string;
  kind: HazardKind;
  title: string;
  description: string;
  category: HazardCategory;
  activity: string | null;
  locationId: string | null;
  locationLabel: string | null;
  area: string | null;
  contractorId: string | null;
  contractorName: string | null;
  likelihood: number;
  severity: number;
  residualLikelihood: number | null;
  residualSeverity: number | null;
  controls: RiskControl[];
  responsibleId: string | null;
  responsibleName: string | null;
  reviewDate: string | null;
  status: HazardStatus;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Risk assessments, JSA, JHA ───────────────────────────────────────────────
export const ASSESSMENT_KINDS = ['risk', 'jsa', 'jha'] as const;
export type AssessmentKind = typeof ASSESSMENT_KINDS[number];
export const ASSESSMENT_KIND_LABELS: Record<AssessmentKind, string> = { risk: 'Risk assessment', jsa: 'Job safety analysis', jha: 'Job hazard analysis' };
export const ASSESSMENT_STATUSES = ['draft', 'submitted', 'approved'] as const;
export type AssessmentStatus = typeof ASSESSMENT_STATUSES[number];

export interface AssessmentRow {
  /** Job step (JSA/JHA) or activity. */
  step: string;
  hazard: string;
  likelihood: number;
  severity: number;
  controls: RiskControl[];
  residualLikelihood: number;
  residualSeverity: number;
}

export interface AmnexAssessment {
  id: string;
  reference: string;
  kind: AssessmentKind;
  title: string;
  activity: string | null;
  locationId: string | null;
  locationLabel: string | null;
  contractorId: string | null;
  contractorName: string | null;
  rows: AssessmentRow[];
  revision: number;
  status: AssessmentStatus;
  reviewDate: string | null;
  returnNote: string | null;
  createdBy: string | null;
  createdByName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  updatedAt: string;
}

export interface AmnexAssessmentRevision { revision: number; rows: AssessmentRow[]; approvedByName: string | null; approvedAt: string }

// ── Inspections ──────────────────────────────────────────────────────────────
export const CHECK_TYPES = ['pass_fail', 'text', 'number', 'date', 'choice'] as const;
export type CheckType = typeof CHECK_TYPES[number];

export interface ChecklistItem {
  id: string;
  section?: string;
  label: string;
  type: CheckType;
  required?: boolean;
  /** For 'choice'. */
  options?: string[];
  /** Ask this item only when the named pass/fail item was answered this way. */
  showIf?: { item: string; equals: 'pass' | 'fail' | 'na' };
}

export const TEMPLATE_STATUSES = ['draft', 'published', 'archived'] as const;
export type TemplateStatus = typeof TEMPLATE_STATUSES[number];

export interface AmnexTemplate {
  id: string;
  familyId: string;
  name: string;
  version: number;
  status: TemplateStatus;
  items: ChecklistItem[];
  updatedAt: string;
}

export const FINDING_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type FindingSeverity = typeof FINDING_SEVERITIES[number];

export interface InspectionAnswer {
  /** pass | fail | na for pass/fail items; the entered value for other types. */
  value: string;
  note?: string;
  severity?: FindingSeverity;
  /** Required on a failed item before submission: who fixes it and by when. */
  contractorId?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
}
export type InspectionAnswers = Record<string, InspectionAnswer>;

export const isItemShown = (item: ChecklistItem, answers: InspectionAnswers): boolean =>
  !item.showIf || answers[item.showIf.item]?.value === item.showIf.equals;

/** What still stops this checklist from being submitted, in plain words. */
export function inspectionProblems(items: ChecklistItem[], answers: InspectionAnswers): string[] {
  const problems: string[] = [];
  for (const item of items.filter((i) => isItemShown(i, answers))) {
    const value = (answers[item.id]?.value ?? '').trim();
    if (!value) {
      if (item.required !== false) problems.push(`Answer “${item.label}”.`);
      continue;
    }
    if (item.type === 'pass_fail' && !['pass', 'fail', 'na'].includes(value)) problems.push(`“${item.label}” must be Pass, Fail or N/A.`);
    if (item.type === 'number' && !Number.isFinite(Number(value))) problems.push(`“${item.label}” must be a number.`);
    if (item.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) problems.push(`“${item.label}” must be a date.`);
    if (item.type === 'choice' && !item.options?.includes(value)) problems.push(`Choose one of the options for “${item.label}”.`);
    if (item.type === 'pass_fail' && value === 'fail') {
      const a = answers[item.id];
      if (!a.severity) problems.push(`Rate the severity of “${item.label}”.`);
      if (!a.note?.trim()) problems.push(`Describe what failed in “${item.label}”.`);
    }
  }
  return problems;
}

export const INSPECTION_STATUSES = ['draft', 'submitted', 'approved', 'returned'] as const;
export type InspectionStatus = typeof INSPECTION_STATUSES[number];

export interface AmnexInspection {
  id: string;
  reference: string;
  templateName: string;
  templateVersion: number;
  items: ChecklistItem[];
  answers: InspectionAnswers;
  locationId: string | null;
  locationLabel: string | null;
  area: string | null;
  contractorId: string | null;
  contractorName: string | null;
  status: InspectionStatus;
  inspectorId: string | null;
  inspectorName: string | null;
  signedName: string | null;
  signedAt: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  passCount: number;
  failCount: number;
  createdAt: string;
}

// ── Incidents ────────────────────────────────────────────────────────────────
export const INCIDENT_TYPES = [
  'near_miss', 'first_aid', 'medical_treatment', 'restricted_work', 'lti', 'fatality', 'occupational_illness',
  'dangerous_occurrence', 'property_damage', 'environmental', 'accident', 'safety_event',
] as const;
export type IncidentType = typeof INCIDENT_TYPES[number];
export const INCIDENT_TYPE_LABELS: Record<IncidentType, string> = {
  near_miss: 'Near miss', first_aid: 'First-aid case', medical_treatment: 'Medical treatment case', restricted_work: 'Restricted work case',
  lti: 'Lost time injury', fatality: 'Fatality', occupational_illness: 'Occupational illness', dangerous_occurrence: 'Dangerous occurrence',
  property_damage: 'Property damage', environmental: 'Environmental incident', accident: 'Accident (not yet classified)', safety_event: 'Other safety event',
};
/** Counted in TRIR. */
export const RECORDABLE_TYPES: readonly IncidentType[] = ['medical_treatment', 'restricted_work', 'lti', 'fatality', 'occupational_illness'];
/** Counted in LTIFR. */
export const LOST_TIME_TYPES: readonly IncidentType[] = ['lti', 'fatality'];

export const INCIDENT_STATUSES = ['reported', 'investigating', 'pending_approval', 'approved', 'closed'] as const;
export type IncidentStatus = typeof INCIDENT_STATUSES[number];

export interface IncidentPerson { name: string; role?: string; employer?: string; injury?: string }
export interface IncidentInvestigation {
  team: string[];
  timeline: { at: string; event: string }[];
  fiveWhys: string[];
  rootCause: string;
  contributingFactors: string[];
}

export interface AmnexIncident {
  id: string;
  reference: string;
  type: IncidentType;
  /** 1 to 5, same scale as the risk matrix. */
  severity: number;
  /** How bad it could credibly have been: what makes a near miss worth investigating. */
  potentialSeverity: number | null;
  title: string;
  description: string;
  occurredAt: string;
  locationId: string | null;
  locationLabel: string | null;
  area: string | null;
  contractorId: string | null;
  contractorName: string | null;
  immediateActions: string | null;
  lostDays: number;
  restrictedDays: number;
  firstAidGiven: boolean;
  /** When the authority was told, and the reference it gave. Whether it must be told is the HSE lead's judgement. */
  authorityNotifiedAt: string | null;
  authorityReference: string | null;
  status: IncidentStatus;
  /** False when the reader may not see names; persons and witnesses are then empty. */
  confidentialVisible: boolean;
  persons: IncidentPerson[];
  witnesses: IncidentPerson[];
  investigation: IncidentInvestigation;
  reportedById: string | null;
  reportedByName: string | null;
  approvedByName: string | null;
  closedByName: string | null;
  createdAt: string;
}

// ── Corrective and preventive actions ────────────────────────────────────────
export const ACTION_SOURCES = ['incident', 'inspection', 'hazard', 'assessment', 'audit', 'environmental', 'management_review', 'permit', 'manual'] as const;
export type ActionSource = typeof ACTION_SOURCES[number];
export const ACTION_STATUSES = ['open', 'in_progress', 'pending_verification', 'closed'] as const;
export type ActionStatus = typeof ACTION_STATUSES[number];
export const ACTION_TYPES = ['corrective', 'preventive'] as const;
export type ActionType = typeof ACTION_TYPES[number];

export interface AmnexAction {
  id: string;
  reference: string;
  sourceType: ActionSource;
  sourceId: string | null;
  sourceReference: string | null;
  title: string;
  description: string | null;
  actionType: ActionType;
  priority: FindingSeverity;
  assigneeId: string | null;
  assigneeName: string | null;
  contractorId: string | null;
  contractorName: string | null;
  dueDate: string | null;
  status: ActionStatus;
  completedById: string | null;
  verifiedByName: string | null;
  closedAt: string | null;
  createdAt: string;
  ageDays: number;
  overdueDays: number;
}

// ── Files, history, options ──────────────────────────────────────────────────
export const AMNEX_ENTITIES = ['hazard', 'assessment', 'inspection', 'incident', 'action'] as const;
export type AmnexEntity = typeof AMNEX_ENTITIES[number];
export const AMNEX_FILE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'mp4', 'mov', 'webm', 'pdf', 'docx', 'xlsx', 'txt'] as const;
export const AMNEX_MAX_FILE_BYTES = 100 * 1024 * 1024;

export interface AmnexFile { id: string; fileName: string; sizeBytes: number; url: string; note: string | null; uploadedByName: string | null; createdAt: string }
export interface AmnexEvent { id: string; action: string; fromStatus: string | null; toStatus: string | null; note: string | null; userName: string | null; createdAt: string }

export interface AmnexOptions {
  access: AmnexAccess;
  matrix: RiskMatrix;
  contractors: { id: string; name: string }[];
  locations: { id: string; label: string; buildingId: string; levelId: string }[];
  people: { id: string; name: string }[];
}

// ── Dashboard and project list ───────────────────────────────────────────────
export interface AmnexRate { value: number | null; /** Why there is no value. */ unavailable: string | null }

export interface AmnexDashboard {
  period: { from: string; to: string };
  incidents: { total: number; nearMisses: number; lostTime: number; recordable: number; environmental: number; lostDays: number };
  byType: { type: IncidentType; count: number }[];
  bySeverity: { severity: number; count: number }[];
  trir: AmnexRate;
  ltifr: AmnexRate;
  manHours: number | null;
  /** Since the latest recorded lost-time injury or fatality, whatever the period; null when none is recorded. */
  daysSinceLostTime: number | null;
  hazards: { open: number; highRisk: number; observations: number; byBand: Record<RiskBand, number> };
  actions: { open: number; overdue: number; pendingVerification: number; closedInPeriod: number; closedOnTime: number; ageing: { bucket: string; count: number }[] };
  inspections: { submitted: number; approved: number; drafts: number; passRate: number | null };
  contractors: { contractorId: string | null; name: string; incidents: number; openHazards: number; openActions: number; overdueActions: number; failedChecks: number }[];
  trend: { month: string; incidents: number; nearMisses: number; observations: number; inspections: number }[];
}

export interface AmnexProjectSummary {
  projectId: string;
  openIncidents: number;
  highRiskObservations: number;
  openActions: number;
  overdueActions: number;
}

export interface AmnexManHours { month: string; contractorId: string | null; contractorName: string | null; hours: number }
