// Request bodies of the record create/update endpoints, beside the list queries in
// list-filters.types.ts. One definition per body: the API DTO class `implements` it (the
// class keeps the class-validator rules), and the web client types its payload with it.
// A field the web app never sends is still listed when the DTO accepts it, marked optional.
import type { IssueCategory, IssueDiscipline, IssueStatus, IssueType, PriorityLevel } from './issue.types';
import type { ProjectOrganizationSlot, RfiDiscipline, RfiImpactLevel, RfiOrigin } from './rfi.types';
import type { SnagStatus } from './snag-item.types';
import type { SubmittalStatus } from './submittal.types';
import type { TransmittalPurpose, TransmittalStatus } from './transmittal.types';
import type { QaInspectionStatus } from './qa-inspection.types';
import type { QaqcRecordType } from './qaqc-roles';

// ── Issues ───────────────────────────────────────────────────────────────────

/** POST /projects/:projectId/issues (CreateIssueDto). */
export interface CreateIssueInput {
  issueType: IssueType;
  title: string;
  description?: string;
  priority?: PriorityLevel;
  discipline: IssueDiscipline;
  category?: IssueCategory;
  trade?: string;
  specificationRef?: string;
  buildingId?: string;
  levelId?: string;
  locationId?: string;
  elementId?: string;
  assignedTo?: string;
  responsibleCompany?: string;
  /** Required on create (API-level only; the DB column stays nullable for older rows). */
  deadline: string;
  captureId?: string;
  drawingId?: string;
  posXNorm?: number;
  posYNorm?: number;
  hotspotYaw?: number;
  hotspotPitch?: number;
  tags?: string[];
  /** View state captured from the BIM viewer when "Raise issue" was clicked. */
  modelId?: string;
  cameraPosX?: number;
  cameraPosY?: number;
  cameraPosZ?: number;
  cameraTargetX?: number;
  cameraTargetY?: number;
  cameraTargetZ?: number;
  screenshotStorageKey?: string;
}

/** PATCH /projects/:projectId/issues/:id (UpdateIssueDto). The API refuses status 'closed'. */
export interface UpdateIssueInput {
  title?: string;
  description?: string;
  priority?: PriorityLevel;
  status?: IssueStatus;
  discipline?: IssueDiscipline;
  category?: IssueCategory;
  trade?: string;
  buildingId?: string;
  levelId?: string;
  locationId?: string;
  elementId?: string | null;
  assignedTo?: string;
  responsibleCompany?: string;
  deadline?: string;
  tags?: string[];
}

// ── RFIs ─────────────────────────────────────────────────────────────────────

/** The impact and assignment fields an RFI create and update share. */
export interface RfiImpactInput {
  /** Legacy boolean shape, still accepted for API clients; the web app sends the levels below. */
  costImpact?: boolean;
  timeImpact?: boolean;
  costImpactLevel?: RfiImpactLevel;
  costImpactAmount?: number;
  costImpactCurrency?: string;
  costImpactDescription?: string;
  timeImpactLevel?: RfiImpactLevel;
  timeImpactDays?: number;
  timeImpactDescription?: string;
  drawingImpactLevel?: RfiImpactLevel;
  drawingImpactDescription?: string;
  drawingUpdateOwnerId?: string;
  timeConsumedHours?: number;
  delayDaysToDate?: number;
  costIncurred?: number;
  costIncurredNote?: string;
  assignedTo?: string;
  dueDate?: string;
}

/** POST /projects/:projectId/rfis (CreateRfiDto). */
export interface CreateRfiInput extends RfiImpactInput {
  subject: string;
  question: string;
  priority?: PriorityLevel;
  discipline: RfiDiscipline;
  /** Required when discipline is 'other'. */
  disciplineOther?: string;
  /** Re-derived on the server from the caller's project role, whatever is sent. */
  raisedByOrganizationSlot?: ProjectOrganizationSlot;
  /** Upload-RFI quick-create fields (an RFI raised and answered elsewhere). */
  origin?: RfiOrigin;
  originReference?: string;
  initialStatus?: 'open' | 'answered' | 'closed';
  answer?: string;
}

/** PATCH /projects/:projectId/rfis/:id (UpdateRfiDto). status takes only 'void'. */
export interface UpdateRfiInput extends RfiImpactInput {
  subject?: string;
  question?: string;
  answer?: string;
  priority?: PriorityLevel;
  status?: 'void';
  discipline?: RfiDiscipline;
  disciplineOther?: string;
  originReference?: string;
}

// ── Snags ────────────────────────────────────────────────────────────────────

/** POST /projects/:projectId/snag-items (CreateSnagItemDto). */
export interface CreateSnagItemInput {
  title: string;
  description?: string;
  location?: string;
  trade?: string;
  priority?: PriorityLevel;
  assignedTo?: string;
  dueDate?: string;
  locationId?: string;
  buildingId?: string;
  levelId?: string;
}

/** PATCH /projects/:projectId/snag-items/:id (UpdateSnagItemDto). */
export interface UpdateSnagItemInput extends Partial<CreateSnagItemInput> {
  status?: SnagStatus;
}

// ── Submittals ───────────────────────────────────────────────────────────────

/** POST /projects/:projectId/submittals (CreateSubmittalDto). */
export interface CreateSubmittalInput {
  title: string;
  specSection?: string;
  description?: string;
  priority?: PriorityLevel;
  discipline?: string;
  revision?: string;
  assignedTo?: string;
  dueDate?: string;
}

/** PATCH /projects/:projectId/submittals/:id (UpdateSubmittalDto). */
export interface UpdateSubmittalInput extends Partial<CreateSubmittalInput> {
  status?: SubmittalStatus;
  reviewComments?: string;
}

// ── Transmittals ─────────────────────────────────────────────────────────────

/** POST /projects/:projectId/transmittals (CreateTransmittalDto). */
export interface CreateTransmittalInput {
  subject: string;
  recipientName: string;
  recipientCompany?: string;
  purpose?: TransmittalPurpose;
  items: string;
  notes?: string;
  dueDate?: string;
}

/** PATCH /projects/:projectId/transmittals/:id (UpdateTransmittalDto). */
export interface UpdateTransmittalInput extends Partial<CreateTransmittalInput> {
  status?: TransmittalStatus;
}

// ── QA inspections ───────────────────────────────────────────────────────────

/** POST /projects/:projectId/qa-inspections (CreateQaInspectionDto). */
export interface CreateQaInspectionInput {
  title: string;
  inspectionType?: string;
  location?: string;
  checklist: string;
  assignedTo?: string;
  inspectionDate?: string;
}

/** PATCH /projects/:projectId/qa-inspections/:id (UpdateQaInspectionDto). */
export interface UpdateQaInspectionInput extends Partial<CreateQaInspectionInput> {
  findings?: string;
  status?: QaInspectionStatus;
}

// ── QA/QC records (NCR, SOR, WIR, MIR) ───────────────────────────────────────

/** POST /projects/:projectId/qaqc (CreateQaqcRecordDto). */
export interface CreateQaqcRecordInput {
  recordType: QaqcRecordType;
  subject: string;
  description: string;
  priority?: PriorityLevel;
  discipline: RfiDiscipline;
  /** Required when discipline is 'other'. */
  disciplineOther?: string;
  locationId?: string;
  assignedTo?: string;
  dueDate?: string;
}
