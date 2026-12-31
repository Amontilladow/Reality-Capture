import type { CompanyRole } from './user.types';
import { getOrgCategory } from './user.types';
import type { DocumentCategory } from './project-document.types';
import type { SiteDrawingWorkflowStatus } from './site-drawing.types';
import { VALID_FOR_SITE_USE_STATUSES } from './site-drawing.types';

// ════════════════════════════════════════════════════════════════════════════
// Engineering Drawing Assurance & Release (EDAR), Moe, 24 Dec 2026.
//
// The fundamental rule: NO Site Drawing is downloadable by the Construction Team until it has an authorised M4
// Engineering release. A consultant's Code A / B is recorded (workflowStatus) but never releases anything by itself.
// Shared by the API (which enforces every rule) and the web app (which only decides what to draw), so the two
// cannot drift apart. Applies to the Site Drawings category; materials, calculations and method statements keep
// their existing rules.
// ════════════════════════════════════════════════════════════════════════════

export const M4_RELEASE_STATUSES = [
  'PENDING_REVIEW', 'UNDER_REVIEW', 'UNDER_RECTIFICATION', 'PENDING_VERIFICATION', 'ON_HOLD', 'RELEASED', 'REVIEW_REQUIRED',
] as const;
export type M4ReleaseStatus = typeof M4_RELEASE_STATUSES[number];

export const M4_RELEASE_STATUS_LABELS: Record<M4ReleaseStatus, string> = {
  PENDING_REVIEW: 'Pending Engineering Review',
  UNDER_REVIEW: 'Under Engineering Review',
  UNDER_RECTIFICATION: 'Under Rectification',
  PENDING_VERIFICATION: 'Pending Final Verification',
  ON_HOLD: 'On Hold',
  RELEASED: 'Released for Construction',
  REVIEW_REQUIRED: 'Review Required (new revision received)',
};

export const M4_RELEASE_STATUS_SHORT: Record<M4ReleaseStatus, string> = {
  PENDING_REVIEW: 'Pending review', UNDER_REVIEW: 'Under review', UNDER_RECTIFICATION: 'Rectification',
  PENDING_VERIFICATION: 'Verification', ON_HOLD: 'On hold', RELEASED: 'Released', REVIEW_REQUIRED: 'Review required',
};

export function isM4ReleaseStatus(v: unknown): v is M4ReleaseStatus {
  return typeof v === 'string' && (M4_RELEASE_STATUSES as readonly string[]).includes(v);
}

// The consultant statuses the Document Controller may record when submitting for engineering review.
export const EDAR_CONSULTANT_CODES = ['A', 'B'] as const;
export type EdarConsultantCode = typeof EDAR_CONSULTANT_CODES[number];
export const EDAR_CODE_TO_STATUS: Record<EdarConsultantCode, SiteDrawingWorkflowStatus> = { A: 'APPROVED', B: 'APPROVED_WITH_COMMENTS' };
export function consultantCodeOf(status: SiteDrawingWorkflowStatus | null | undefined): EdarConsultantCode | null {
  if (status === 'APPROVED' || status === 'APPROVED_FOR_CONSTRUCTION') return 'A';
  if (status === 'APPROVED_WITH_COMMENTS') return 'B';
  return null;
}
export function isConsultantApproved(status: SiteDrawingWorkflowStatus | null | undefined): boolean {
  return Boolean(status && VALID_FOR_SITE_USE_STATUSES.includes(status));
}

// ── Who does what (existing company roles only; no new roles) ───────────────

// Responsible reviewers who may accept and release, assign, hold, verify: the Technical Manager, Technical Coordinator,
// Architect, Electrical Engineer and Mechanical Engineer named in the brief (with their senior grades), plus the
// Engineering Manager and the Super Admin, whose existing permission profile is full approval everywhere. The Document
// Controller is deliberately absent: managing documents never carries release authority.
export const EDAR_REVIEWER_COMPANY_ROLES: readonly CompanyRole[] = [
  'super_admin', 'engineering_manager', 'technical_manager', 'technical_coordinator',
  'architect', 'senior_architect', 'electrical_engineer', 'senior_electrical_engineer',
  'mechanical_engineer', 'senior_mechanical_engineer', 'mechanical_engineer_general', 'senior_mechanical_engineer_general',
];

export function canReviewEdarByRole(role: CompanyRole | null | undefined): boolean {
  return Boolean(role && EDAR_REVIEWER_COMPANY_ROLES.includes(role));
}

// Engineers an action can be assigned to: the whole Engineering Team category, the Engineering Manager and every reviewer.
export function canBeAssignedEdarByRole(role: CompanyRole | null | undefined): boolean {
  if (!role) return false;
  if (canReviewEdarByRole(role)) return true;
  const c = getOrgCategory(role);
  return c === 'engineering_team' || c === 'engineering_manager';
}

// Escalations (20 h, 24 h) go to these roles on the project.
export const EDAR_ESCALATION_COMPANY_ROLES: readonly CompanyRole[] = ['technical_manager', 'engineering_manager'];

// Who may DOWNLOAD a Site Drawing that is NOT yet released (always with the amber PENDING REVIEW stamp): exactly the
// roles that could already download drawings outside the Construction Team (Super Admin, Company Admin, Technical
// Coordinator, Technical Manager). Nobody gains a download right. Everyone else, the Construction Team first, can
// download a released drawing or nothing (the Construction Team downloads released drawings only).
const UNRELEASED_DOWNLOAD_ROLES: readonly CompanyRole[] = ['super_admin', 'company_admin', 'technical_coordinator', 'technical_manager'];
export function canDownloadUnreleasedByRole(role: CompanyRole | null | undefined): boolean {
  return Boolean(role && UNRELEASED_DOWNLOAD_ROLES.includes(role));
}

// Who may VIEW the unstamped original of an unreleased drawing (to review it): the download roles above, the
// Engineering Team and Engineering Manager (they review and rectify) and Document Control (document management).
// Everyone else is shown only the amber PENDING REVIEW viewing copy.
export function canViewUnreleasedOriginalByRole(role: CompanyRole | null | undefined): boolean {
  if (!role) return false;
  if (canDownloadUnreleasedByRole(role) || canReviewEdarByRole(role)) return true;
  const c = getOrgCategory(role);
  return c === 'engineering_team' || c === 'engineering_manager' || c === 'document_control';
}

// Does EDAR govern this document? Site Drawings only.
export function isEdarGoverned(documentCategory: DocumentCategory | null | undefined): boolean {
  return !documentCategory || documentCategory === 'SITE_DRAWING';
}

export interface EdarGateRevision {
  workflowStatus: SiteDrawingWorkflowStatus;
  isSuperseded: boolean;
  m4ReleaseStatus?: M4ReleaseStatus | null;
}

// Released for construction: current, consultant-approved (A/B) AND explicitly released by M4 Engineering. The API
// additionally requires an active release record (enforced by the database guard trigger).
export function isEdarReleased(r: EdarGateRevision): boolean {
  return !r.isSuperseded && r.m4ReleaseStatus === 'RELEASED' && isConsultantApproved(r.workflowStatus);
}

// Why this role may not DOWNLOAD this Site Drawing revision under EDAR, or null when it may. Viewing stays possible
// (an unreleased drawing is shown only as the amber PENDING REVIEW copy to anyone who could not download it).
export function edarDownloadBlockReason(role: CompanyRole | null | undefined, r: EdarGateRevision): string | null {
  if (r.isSuperseded) return null; // the existing superseded rules apply unchanged
  if (isEdarReleased(r)) return null;
  if (canDownloadUnreleasedByRole(role)) return null;
  return 'This drawing has not been released for construction by M4 Engineering yet. You can view it, but not download it.';
}

// Viewing an unreleased current drawing: anyone outside engineering and document control gets the amber-stamped viewing
// copy, never the original file (a view URL is the file: whoever has it can save it).
export function edarViewNeedsPendingCopy(role: CompanyRole | null | undefined, r: EdarGateRevision): boolean {
  return !r.isSuperseded && !isEdarReleased(r) && !canViewUnreleasedOriginalByRole(role);
}

// ── Stamps ─────────────────────────────────────────────────────────────────
export const EDAR_STAMP_GREEN = '#15803d';
export const EDAR_STAMP_AMBER = '#b45309';

export interface EdarReleaseStampDetails {
  reviewerName: string;
  releasedAt: string | Date;
  revisionNumber: string;
  releaseRef: string;
}

export interface EdarStamp {
  kind: 'released' | 'pending';
  color: string;
  label: string;
  lines: [string, string, string];
  details: string[];
}

function stampDate(d: string | Date): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${String(x.getUTCDate()).padStart(2, '0')} ${months[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
}

// GREEN only after an authorised release; AMBER otherwise. Wording exactly as specified.
export function edarStamp(release: EdarReleaseStampDetails | null, revisionNumber: string): EdarStamp {
  if (release) {
    return {
      kind: 'released', color: EDAR_STAMP_GREEN, label: 'M4 ENGINEERING RELEASED',
      lines: ['M4 ENGINEERING', 'REVIEWED & RELEASED', 'RELEASED FOR CONSTRUCTION'],
      details: [
        `REVIEWER: ${release.reviewerName.toUpperCase()}`,
        `RELEASED: ${stampDate(release.releasedAt)}`,
        `REV: ${release.revisionNumber}`,
        `REF: ${release.releaseRef}`,
      ],
    };
  }
  return {
    kind: 'pending', color: EDAR_STAMP_AMBER, label: 'PENDING ENGINEERING APPROVAL',
    lines: ['M4 ENGINEERING', 'PENDING REVIEW', 'NOT RELEASED FOR CONSTRUCTION'],
    details: [`REV: ${revisionNumber}`],
  };
}

// ── SLA ─────────────────────────────────────────────────────────────────────
export interface EdarSlaSettings {
  slaHours: number;
  reminderHours: number;
  escalationHours: number;
  workingHoursEnabled: boolean;
  workingDays: number[]; // ISO weekday: 1 = Monday ... 7 = Sunday
  workingStart: string; // 'HH:MM'
  workingEnd: string; // 'HH:MM'
  timeZone: string;
}

export const EDAR_DEFAULT_SLA: EdarSlaSettings = {
  slaHours: 24, reminderHours: 12, escalationHours: 20, workingHoursEnabled: false,
  workingDays: [1, 2, 3, 4, 5], workingStart: '08:00', workingEnd: '17:00', timeZone: 'Asia/Dubai',
};

function zonedParts(d: Date, timeZone: string): { weekday: number; minutes: number; y: number; m: number; day: number } {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1;
  return { weekday: wd, minutes: Number(p.hour) * 60 + Number(p.minute), y: Number(p.year), m: Number(p.month), day: Number(p.day) };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

// Adds `hours` of SLA time to `start`. Clock hours by default; with the working-hours calendar on, only time inside the
// project's working days and hours counts (minute steps, bounded). Reassignment never calls this again: the deadline is
// fixed at submission.
export function addSlaHours(start: Date, hours: number, s: EdarSlaSettings): Date {
  if (!s.workingHoursEnabled) return new Date(start.getTime() + hours * 3_600_000);
  const open = toMinutes(s.workingStart); const close = toMinutes(s.workingEnd);
  let remaining = Math.round(hours * 60);
  let t = new Date(start.getTime());
  t.setUTCSeconds(0, 0);
  // Bounded walk: at most ~60 days of calendar time.
  for (let guard = 0; remaining > 0 && guard < 60 * 24 * 60; guard += 1) {
    const z = zonedParts(t, s.timeZone);
    const working = s.workingDays.includes(z.weekday) && z.minutes >= open && z.minutes < close;
    if (working) {
      const step = Math.min(remaining, close - z.minutes);
      t = new Date(t.getTime() + step * 60_000);
      remaining -= step;
    } else {
      // Jump to the next minute boundary that could be working time (next hour), cheaply.
      const step = z.minutes < open && s.workingDays.includes(z.weekday) ? open - z.minutes : 60 - (z.minutes % 60) || 60;
      t = new Date(t.getTime() + step * 60_000);
    }
  }
  return t;
}

// ── API shapes ──────────────────────────────────────────────────────────────
export type EdarActionStatus = 'OPEN' | 'ASSIGNED' | 'PENDING_VERIFICATION' | 'VERIFIED' | 'CLOSED_NO_CHANGE' | 'SUPERSEDED';
export const EDAR_ACTION_STATUS_LABELS: Record<EdarActionStatus, string> = {
  OPEN: 'Open', ASSIGNED: 'Assigned', PENDING_VERIFICATION: 'Pending verification', VERIFIED: 'Verified',
  CLOSED_NO_CHANGE: 'Closed (no change)', SUPERSEDED: 'Superseded',
};
export function isEdarActionClosed(s: EdarActionStatus): boolean {
  return s === 'VERIFIED' || s === 'CLOSED_NO_CHANGE' || s === 'SUPERSEDED';
}

export interface EdarProjectSettings extends EdarSlaSettings {
  projectId: string;
  codeALabel: string;
  codeADescription: string | null;
  codeBLabel: string;
  codeBDescription: string | null;
  defaultReviewerId: string | null;
}

export interface EdarCycle {
  id: string;
  drawingId: string;
  revisionId: string;
  status: M4ReleaseStatus;
  origin: 'upload' | 'new_revision' | 'backfill' | 'reopened';
  holdKind: 'consultant' | 'engineering' | null;
  holdReason: string | null;
  holdClarification: string | null;
  consultantStatus: SiteDrawingWorkflowStatus | null;
  submittedBy: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  submissionNote: string | null;
  slaDueAt: string | null;
  firstDispositionAt: string | null;
  responsibleReviewerId: string | null;
  responsibleReviewerName: string | null;
  closedAt: string | null;
  closedReason: 'released' | 'superseded' | 'replaced' | null;
  createdAt: string;
}

export interface EdarEvidence {
  id: string;
  kind: 'revised_drawing' | 'supporting';
  originalFilename: string;
  fileSizeBytes: number | null;
  uploadedByName: string | null;
  createdAt: string;
}

export interface EdarAction {
  id: string;
  commentId: string;
  drawingId: string;
  drawingNumber: string;
  revisionId: string;
  revisionNumber: string;
  cycleId: string;
  status: EdarActionStatus;
  responsibleDiscipline: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  assignedByName: string | null;
  assignedAt: string | null;
  instructions: string | null;
  dueDate: string | null;
  requiresDrawingChange: boolean;
  requiresExternalApproval: boolean;
  externalApprovalStatus: 'NOT_REQUIRED' | 'PENDING' | 'OBTAINED';
  externalApprovalRef: string | null;
  responseText: string | null;
  justification: string | null;
  rectifiedBy: string | null;
  rectifiedByName: string | null;
  submittedForVerificationAt: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
  evidence: EdarEvidence[];
}

export interface EdarComment {
  id: string;
  commentRef: string;
  scope: 'drawing' | 'package';
  packageLabel: string | null;
  appliesToEntirePackage: boolean;
  originalText: string;
  pageRef: string | null;
  locationRef: string | null;
  discipline: string | null;
  requiredAction: string | null;
  createdByName: string | null;
  createdAt: string;
  // Package comments: resolved only when every affected drawing's action is closed.
  affectedCount: number;
  closedCount: number;
  resolved: boolean;
  actions: EdarAction[];
}

export interface EdarReleaseRecord {
  id: string;
  releaseRef: string;
  drawingId: string;
  revisionId: string;
  drawingNumber: string;
  revisionNumber: string;
  consultantStatus: SiteDrawingWorkflowStatus;
  reviewerName: string;
  authorizedRole: string;
  releaseMode: 'direct' | 'after_actions';
  verificationSummary: { commentRef: string; status: string; verifiedBy?: string | null; justification?: string | null }[];
  note: string | null;
  releasedAt: string;
  invalidatedAt: string | null;
  invalidatedReason: string | null;
}

export interface EdarEvent {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorName: string | null;
  detail: Record<string, unknown> | null;
  revisionNumber: string | null;
  createdAt: string;
}

export interface EdarDrawingReview {
  drawingId: string;
  documentCategory: DocumentCategory;
  currentRevisionId: string | null;
  m4ReleaseStatus: M4ReleaseStatus | null;
  cycle: EdarCycle | null;
  comments: EdarComment[];
  releases: EdarReleaseRecord[];
  events: EdarEvent[];
  activeRelease: EdarReleaseRecord | null;
  canReview: boolean;
  canAssignReviewer: boolean;
  canSubmit: boolean;
  settings: EdarProjectSettings;
}

export interface EdarDashboard {
  pendingReview: number;
  overdue: number;
  openActions: number;
  pendingVerification: number;
  onHold: number;
  released: number;
  underReview: number;
  underRectification: number;
  reviewRequired: number;
  notSubmitted: number;
  byDiscipline: { discipline: string; openActions: number }[];
  overdueItems: { drawingId: string; drawingNumber: string; revisionNumber: string; slaDueAt: string; reviewerName: string | null }[];
  myActions: { applicabilityId: string; drawingId: string; drawingNumber: string; commentRef: string; status: EdarActionStatus; dueDate: string | null }[];
}

// Register row summary attached to each Site Drawing's current revision.
export interface EdarRowSummary {
  m4ReleaseStatus: M4ReleaseStatus | null;
  pendingCommentCount: number;
  responsibleReviewerName: string | null;
  submittedAt: string | null;
  slaDueAt: string | null;
  overdue: boolean;
  releaseRef: string | null;
}

export const EDAR_REGISTER_FILTERS = ['pending', 'rectification', 'verification', 'on_hold', 'released', 'overdue'] as const;
export type EdarRegisterFilter = typeof EDAR_REGISTER_FILTERS[number];
export const EDAR_REGISTER_FILTER_LABELS: Record<EdarRegisterFilter, string> = {
  pending: 'Pending engineering review', rectification: 'Under rectification', verification: 'Pending verification',
  on_hold: 'On hold', released: 'Released for construction', overdue: 'Overdue reviews',
};
export const EDAR_REGISTER_FILTER_STATUSES: Record<Exclude<EdarRegisterFilter, 'overdue'>, M4ReleaseStatus[]> = {
  pending: ['PENDING_REVIEW', 'REVIEW_REQUIRED', 'UNDER_REVIEW'],
  rectification: ['UNDER_RECTIFICATION'],
  verification: ['PENDING_VERIFICATION'],
  on_hold: ['ON_HOLD'],
  released: ['RELEASED'],
};

// Nobody picks a reviewer in normal work: it is whoever reviews. Only these roles may name one, for when the person
// responsible for a document is not available.
export const EDAR_ASSIGN_REVIEWER_ROLES = ['technical_manager', 'super_admin'] as const;
