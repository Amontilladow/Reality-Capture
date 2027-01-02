// Legacy status vocabulary: still the only values any RFI created through
// the old create()/update() methods can carry. Kept as live legal values
// (both at the DB CHECK constraint and here) since existing rows use them
// and the current, unmodified-in-Phase-1 frontend filters on them.
export type RfiLegacyStatus = 'open' | 'answered' | 'closed' | 'void';
export type RfiStatus = RfiLegacyStatus;
export type RfiPriority = 'critical' | 'high' | 'medium' | 'low';

export const RFI_PRIORITY_LABELS: Record<RfiPriority, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

// Full enterprise workflow vocabulary (Phase 1). 'open' and 'answered' are
// the legacy names for the same lifecycle positions as 'submitted' and
// 'responded' respectively; new workflow endpoints (rfis.service.ts
// submit()/requestClarification()/respond()/submitForReview()/decideReview()/
// close()) never WRITE 'open'/'answered', only read/transition-from them for
// pre-existing rows. The general edit (PATCH) never changes the status.
export const RFI_WORKFLOW_STATUSES = [
  'draft',
  'open',
  'submitted',
  'under_review',
  'awaiting_clarification',
  'responded',
  'answered',
  'closed',
  'rejected',
  'cancelled',
  'void',
] as const;

export type RfiWorkflowStatus = typeof RFI_WORKFLOW_STATUSES[number];

// The RFI state machine's status sets, shared by the API (which enforces
// them) and the web app (which only hides controls that would be refused).
// 'open' and 'answered' are the legacy names for 'submitted' and 'responded'.
const rfiStatusSet = (...statuses: RfiWorkflowStatus[]): ReadonlySet<string> => new Set<string>(statuses);
/** Finished: no further transition. A closed RFI can never be reopened (the owner's rule). */
export const RFI_TERMINAL_STATUSES = rfiStatusSet('closed', 'rejected', 'cancelled', 'void');
/** Where a request for clarification may start. */
export const RFI_CLARIFICATION_SOURCE_STATUSES = rfiStatusSet('submitted', 'open', 'under_review');
/** Where a response may start. */
export const RFI_RESPOND_SOURCE_STATUSES = rfiStatusSet('submitted', 'open', 'under_review', 'awaiting_clarification');
/** Waiting on someone: counted as open (legacy 'open' = 'submitted'). */
export const RFI_OPEN_STATUSES = ['open', 'submitted', 'under_review', 'awaiting_clarification'] as const satisfies readonly RfiWorkflowStatus[];
/** Answered, awaiting closure (legacy 'answered' = 'responded'). */
export const RFI_ANSWERED_STATUSES = ['answered', 'responded'] as const satisfies readonly RfiWorkflowStatus[];
/** Nothing more is owed on it, so it can't be overdue: answered or finished. */
export const RFI_DONE_STATUSES = ['answered', 'responded', 'closed', 'rejected', 'cancelled', 'void'] as const satisfies readonly RfiWorkflowStatus[];
/** Where a submit-for-review may start: (responded|answered) -> under_review. */
export const RFI_REVIEW_SOURCE_STATUSES = rfiStatusSet('responded', 'answered');

export const RFI_WORKFLOW_STATUS_LABELS: Record<RfiWorkflowStatus, string> = {
  draft: 'Draft',
  open: 'Open',
  submitted: 'Submitted',
  under_review: 'Under review',
  awaiting_clarification: 'Awaiting clarification',
  responded: 'Responded',
  answered: 'Answered',
  closed: 'Closed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  void: 'Void',
};

// 4-state cost/time impact level, replacing the plain boolean going
// forward (the boolean columns/DTO fields stay for backward compatibility;
//; see rfi.types.ts consumers in rfis.service.ts).
export type RfiImpactLevel = 'no' | 'yes' | 'potential' | 'tbd';

export const RFI_IMPACT_LEVELS: readonly RfiImpactLevel[] = ['no', 'yes', 'potential', 'tbd'] as const;

export const RFI_IMPACT_LEVEL_LABELS: Record<RfiImpactLevel, string> = {
  no: 'No',
  yes: 'Yes',
  potential: 'Potential',
  tbd: 'TBD',
};

// Same underlying 4-state values as RfiImpactLevel above (no schema change,
// no new enum values; see migration 044/045) but with the field-specific
// wording requested for "Drawing/Model Updated": 'potential'/'tbd' aren't
// generic "maybe" states here, they're two distinct reasons a drawing/model
// update is still undecided. Kept as its own label map rather than
// overloading RFI_IMPACT_LEVEL_LABELS, which cost/time impact still use
// unchanged.
export const DRAWING_UPDATE_STATUS_LABELS: Record<RfiImpactLevel, string> = {
  no: 'No',
  yes: 'Yes',
  potential: 'TBC (Awaiting Engineer Decision)',
  tbd: 'TBC (Subject to Time/Cost Approval)',
};

// Six named stakeholder organization slots, one per project, each with its
// own logo for the RFI PDF header (project_organizations table).
export const PROJECT_ORGANIZATION_SLOTS = [
  'client',
  'pmc',
  'ldc',
  'main_contractor',
  'subcontractor',
  'supervision',
  'cost_consultant',
] as const;

export type ProjectOrganizationSlot = typeof PROJECT_ORGANIZATION_SLOTS[number];

/** The parties printed in an RFI's header; the cost consultant takes no part in RFIs. */
export const RFI_HEADER_SLOTS: readonly ProjectOrganizationSlot[] = PROJECT_ORGANIZATION_SLOTS.filter((s) => s !== 'cost_consultant');

export const PROJECT_ORGANIZATION_SLOT_LABELS: Record<ProjectOrganizationSlot, string> = {
  client: 'Client',
  pmc: 'PMC',
  ldc: 'Lead Design Consultant',
  main_contractor: 'Main Contractor',
  subcontractor: 'Subcontractor',
  supervision: 'Supervision Consultant',
  cost_consultant: 'Cost Consultant',
};

// rfi_attachments.kind; which side of the record the file belongs to.
export type RfiAttachmentKind = 'query' | 'response' | 'comment';

// Where an RFI's record came from: 'platform' (the default: raised and
// tracked here end to end) vs. one a DC backfills after it was actually
// raised/answered on another system entirely (Aconex/Procore/email) and
// just needs logging here for one unified register. originReference holds
// that other platform's own reference number, if any; this app still
// assigns its own rfiNumber regardless, so the two can be cross-referenced
// rather than one replacing the other.
export const RFI_ORIGINS = ['platform', 'aconex', 'procore', 'email', 'other'] as const;
export type RfiOrigin = typeof RFI_ORIGINS[number];
export const RFI_ORIGIN_LABELS: Record<RfiOrigin, string> = {
  platform: 'Raised on platform',
  aconex: 'Aconex',
  procore: 'Procore',
  email: 'Email',
  other: 'Other',
};

export const RFI_ATTACHMENT_KINDS: readonly RfiAttachmentKind[] = ['query', 'response', 'comment'] as const;

export const RFI_DOCUMENT_TYPES = [
  'drawing',
  'specification',
  'method_statement',
  'calculation',
  'schedule',
  'photo',
  'contract',
  'email',
  'site_instruction',
  'submittal',
  'model',
  'bim',
  'report',
  'other',
] as const;

export type RfiDocumentType = typeof RFI_DOCUMENT_TYPES[number];

export const RFI_DOCUMENT_TYPE_LABELS: Record<RfiDocumentType, string> = {
  drawing: 'Drawing',
  specification: 'Specification',
  method_statement: 'Method Statement',
  calculation: 'Calculation',
  schedule: 'Schedule',
  photo: 'Photo',
  contract: 'Contract',
  email: 'Email',
  site_instruction: 'Site Instruction',
  submittal: 'Submittal',
  model: 'Model',
  bim: 'BIM',
  report: 'Report',
  other: 'Other',
};

export const RFI_DISCIPLINES = [
  'civil',
  'structural',
  'architectural',
  'interior_design',
  'mechanical',
  'electrical',
  'plumbing',
  'hvac',
  'general',
  'infra',
  'mep_general',
  'elv',
  'av',
  'other',
] as const;

export type RfiDiscipline = typeof RFI_DISCIPLINES[number];

export const RFI_DISCIPLINE_LABELS: Record<RfiDiscipline, string> = {
  civil: 'Civil',
  structural: 'Structural',
  architectural: 'Architectural',
  interior_design: 'Interior Design',
  mechanical: 'Mechanical',
  electrical: 'Electrical',
  plumbing: 'Plumbing',
  hvac: 'HVAC',
  general: 'General',
  infra: 'Infra',
  mep_general: 'MEP (General)',
  elv: 'ELV',
  av: 'AV',
  other: 'Other',
};

// Short codes used in the RFI numbering scheme:
// {ProjectCode}-{OrgCode}-RFI-{DisciplineCode}-{0001}
export const RFI_DISCIPLINE_CODES: Record<RfiDiscipline, string> = {
  civil: 'CIV',
  structural: 'STR',
  architectural: 'ARC',
  interior_design: 'ID',
  mechanical: 'MEC',
  electrical: 'ELE',
  plumbing: 'PLM',
  hvac: 'HVAC',
  general: 'GEN',
  infra: 'INFRA',
  mep_general: 'MEP',
  elv: 'ELV',
  av: 'AV',
  other: 'OTH',
};

// External stakeholder access: lets a Lead Design Consultant/PMC/Client
// respond to or review an RFI via an opaque, expiring, revocable link with
// no M4OS account (rfi_external_access table, migration 043).
export const RFI_EXTERNAL_ACCESS_ACTIONS = ['respond', 'review', 'comment_only'] as const;
export type RfiExternalAccessAction = typeof RFI_EXTERNAL_ACCESS_ACTIONS[number];

export const RFI_EXTERNAL_ACCESS_ACTION_LABELS: Record<RfiExternalAccessAction, string> = {
  respond: 'Respond',
  review: 'Review (approve/reject)',
  comment_only: 'Comment only',
};

// One row per generated link. `token` is only ever present in the response
// to the generate call itself; list/revoke responses omit it (see
// RfiExternalAccessService), same "don't re-display a bearer secret"
// practice as this codebase already applies to other credential-shaped
// values.
export interface RfiExternalAccess {
  id: string;
  companyId: string;
  projectId: string;
  rfiId: string;
  organizationSlot: ProjectOrganizationSlot;
  action: RfiExternalAccessAction;
  recipientEmail: string;
  recipientName?: string;
  token?: string;
  expiresAt: string;
  revokedAt?: string;
  revokedBy?: string;
  usedAt?: string;
  createdBy: string;
  createdAt: string;
}

// The deliberately narrow read model GET /public/rfis/external/:token
// returns; subject/question/discipline/due date, this RFI's own
// query-kind attachments and comment thread, and which action this
// specific link authorizes. Never the wider findOne() shape, never
// anything about other RFIs or the rest of the project.
export interface RfiExternalDetail {
  rfiNumber?: string;
  subject: string;
  question: string;
  discipline?: RfiDiscipline;
  disciplineOther?: string;
  status: RfiWorkflowStatus;
  dueDate?: string;
  answer?: string;
  action: RfiExternalAccessAction;
  organizationSlot: ProjectOrganizationSlot;
  // "Closed by whom, as which party, when"; shown to external viewers
  // too (not just internal ones), same fields/fallback as Rfi's own
  // closedByName/closedAsOrganizationSlot/closedByExternalEmail/closedAt.
  closedAt?: string;
  closedByName?: string;
  closedAsOrganizationSlot?: ProjectOrganizationSlot;
  closedByExternalEmail?: string;
  attachments: { id: string; filename: string; attachmentReadUrl?: string }[];
  comments: { id: string; userName?: string; organizationSlot?: ProjectOrganizationSlot; body: string; createdAt: string }[];
}

export interface Rfi {
  id: string;
  companyId: string;
  projectId: string;
  rfiNumber?: string;
  subject: string;
  question: string;
  answer?: string;
  // The full workflow vocabulary: the backend's submit/requestClarification/
  // respond/submitForReview/decideReview/close endpoints (rfis.service.ts)
  // write these values into the same column as the legacy open/answered/closed/void.
  status: RfiWorkflowStatus;
  priority: RfiPriority;
  discipline?: RfiDiscipline;
  disciplineOther?: string;
  // Legacy yes/no columns, written in step with the levels below. Read the
  // levels: they are NOT NULL and were backfilled from these (migration 028).
  costImpact: boolean;
  timeImpact: boolean;
  costImpactLevel: RfiImpactLevel;
  costImpactAmount?: number;
  costImpactCurrency?: string;
  costImpactDescription?: string;
  timeImpactLevel: RfiImpactLevel;
  timeImpactDays?: number;
  timeImpactDescription?: string;
  // Actual figures to date, kept apart from the estimate (migration 143).
  timeConsumedHours?: number;
  delayDaysToDate?: number;
  costIncurred?: number;
  costIncurredNote?: string;
  // Third impact field (migration 044), structurally identical to cost/time
  // above but with no amount/currency-or-days companion; just level +
  // description. drawingUpdateApplied only means anything once
  // drawingImpactLevel != 'no' (see RfisService's own comment).
  drawingImpactLevel?: RfiImpactLevel;
  drawingImpactDescription?: string;
  drawingUpdateOwnerId?: string;
  drawingUpdateApplied?: boolean;
  drawingUpdateAppliedAt?: string;
  drawingUpdateAppliedBy?: string;
  // A separate milestone from drawingUpdateApplied (migration 045): whether
  // the updated drawing/model was actually distributed to the site team,
  // not just updated. Same "only means anything once drawingImpactLevel !=
  // 'no'" rule.
  drawingUpdateSentToSite?: boolean;
  drawingUpdateSentToSiteAt?: string;
  drawingUpdateSentToSiteBy?: string;
  queryStamp?: string;
  answerStamp?: string;
  assignedTo?: string;
  dueDate?: string;
  answeredAt?: string;
  answeredBy?: string;
  // closedAt/closedBy columns have existed since migration 001 but were
  // never written to until close()/decideReview()'s approve branch started
  // setting them (migration 046): a historical RFI closed before that
  // shipped has all four of these as undefined, which the UI must render as
  // "nothing extra," not an error or placeholder.
  closedAt?: string;
  closedBy?: string;
  // Which party closed it (client/pmc/ldc/main_contractor/subcontractor);
  // same PROJECT_ORGANIZATION_SLOTS vocabulary rfi_comments/
  // rfi_external_access already use, deliberately not a new list.
  closedAsOrganizationSlot?: ProjectOrganizationSlot;
  // Display fallback for when closedBy points at the reserved per-company
  // external-actions system account (see RfiExternalAccessService), which
  // has no real human name; snapshotted from the external actor's email
  // at the moment of closing, not joined back to rfi_external_access later.
  closedByExternalEmail?: string;
  // Which organization raised this RFI in the first place; defaults to
  // 'main_contractor' for every RFI created before this field existed and
  // for any new one raised normally. Drives the "Main Contractor's RFIs" /
  // "Subcontractor's RFIs" split views (RfisLandingPage/RfisPage's `view`
  // prop): main = everything except 'subcontractor', subcontractor = only
  // 'subcontractor'. Forced server-side to 'subcontractor' for anyone
  // raising it while holding the 'subcontractor' project role, regardless
  // of what a client sends (see RfisService.create()).
  raisedByOrganizationSlot: ProjectOrganizationSlot;
  origin: RfiOrigin;
  originReference?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  // Joined
  createdByName?: string;
  assignedToName?: string;
  closedByName?: string;
  // rfis.service.ts findOne()/getPdfData() already join and return this
  // (u_ans.first_name || ' ' || u_ans.last_name AS answered_by_name): it
  // was missing from this interface even though the backend has always sent
  // it. Added here rather than worked around with an `as` cast at every
  // call site.
  answeredByName?: string;
  // Joined name for drawingUpdateOwnerId: undefined when no owner is set
  // (the detail/list views show "Unassigned" in that case, same as
  // assignedToName). The assignedTo fallback the reminder endpoint and the
  // Reports not-applied list use only applies at the point of resolving who
  // to notify; it's not baked into this field.
  drawingUpdateOwnerName?: string;
}

/** Per-project RFI counts (GET /projects/:projectId/rfis/summary). */
export interface RfiSummary {
  total: number;
  open: number;
  answered: number;
  overdue: number;
}
