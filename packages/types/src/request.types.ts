// ══════════════════════════════════════════════════════════════════════════
// Company requests (leave, IT service and the types an administrator adds).
// Shared by the API's RequestsService and the web client. Shapes that carry
// timestamps take a TDate parameter: the API builds them with Date (what
// postgres.js returns), the client reads them as ISO strings (the default).
// ══════════════════════════════════════════════════════════════════════════

export type RequestKind = 'leave' | 'it' | 'generic';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'closed' | 'cancelled';
export type RequestBrand = 'm4' | 'mfour';
export type RequestChainAction = 'approve' | 'hr_review' | 'fulfil';
export type RequestStepStatus = 'waiting' | 'active' | 'done' | 'rejected' | 'skipped';
export type RequestFieldType = 'text' | 'textarea' | 'date' | 'number' | 'select' | 'checkbox';
export type RequestLeaveType = 'annual' | 'sick' | 'unpaid' | 'emergency' | 'other';

/** One step of a request type's approval chain, as the administrator configured it. */
export interface RequestChainEntry { role: string; label: string; action: RequestChainAction; optional?: boolean }
/** One field of an administrator-defined (generic) request type. */
export interface RequestFieldDef { key: string; label: string; type: RequestFieldType; required?: boolean; options?: string[] }

/** The requester's details copied onto the request when it is submitted, so later profile edits never rewrite it. */
export interface RequestEmployeeSnapshot {
  name: string; email: string; mobile: string | null; employeeNo: string | null; designation: string | null;
  department: string | null; trade: string | null; joinDate: string | null; project: string | null; signatureKey: string | null;
}

/** A leave request's own data, as validated by the API. (Type aliases, not interfaces, so they fit RequestData's index signature.) */
export type LeaveRequestData = {
  leaveType: RequestLeaveType; from: string; to: string; totalDays: number;
  replacementRequired: boolean; replacementName: string | null; remarks: string | null;
  overseasContact: string | null; overseasEmail: string | null; overseasAddress: string | null;
};
/** An IT service request's own data, as validated by the API. `team` is a key of the API's TEAMS catalogue. */
export type ItRequestData = {
  employeeNo: string; email: string; designation: string | null; mobile: string | null;
  items: string[]; team: string; reason: string | null; softwarePurpose: string | null; hardwarePurpose: string | null;
  otherSoftware: string | null; otherHardware: string | null;
};

/**
 * The `data` of a request: the leave or IT fields for those kinds, or, for a generic type, one value per field key
 * the administrator defined (hence the index signature). `employee` is added by the API on submit; older or partial
 * payloads may lack some of its details.
 */
export type RequestData = Partial<LeaveRequestData> & Partial<ItRequestData> & {
  employee?: Partial<RequestEmployeeSnapshot>;
  [fieldKey: string]: unknown;
};

/** HR's section of the leave form. Empty until HR first saves it. */
export type RequestHrData = Partial<{
  lastLeaveFrom: string | null; lastLeaveTo: string | null; lastLeaveDays: number | null; delayDays: number | null;
  entitledDays: number | null; newBalance: number | null;
  passportExpiry: string | null; visaExpiry: string | null; labourCardExpiry: string | null;
  ticketEligible: boolean | null; remarks: string | null; comments: string | null;
}>;
/** What the IT department recorded when it fulfilled the request. Empty until then. */
export type RequestFulfilData = Partial<{ notes: string | null; doneBy: string; doneAt: string }>;

/** A request type as the catalogue lists it. */
export interface RequestType {
  id: string; slug: string; name: string; kind: RequestKind; formCode: string | null; brand: RequestBrand;
  fields: RequestFieldDef[]; chain: RequestChainEntry[]; isActive: boolean; sortOrder: number;
}

/** The columns every request list row carries. */
export interface RequestListItem<TDate = string> {
  id: string; number: number; status: RequestStatus; projectId: string | null; submittedAt: TDate; data: RequestData;
  typeSlug: string; typeName: string; typeKind: RequestKind; requesterFirstName: string; requesterLastName: string;
}
/** A row of the requester's own list. */
export interface MyRequestListItem<TDate = string> extends RequestListItem<TDate> { closedAt: TDate | null; waitingFor: string | null }
/** A row of the approver's inbox: the request plus the active step waiting for the caller. */
export interface InboxRequestListItem<TDate = string> extends RequestListItem<TDate> { stepId: string; stepLabel: string; stepAction: RequestChainAction }

export interface RequestStepRecord<TDate = string> {
  id: string; seq: number; roleKey: string; label: string; action: RequestChainAction; userId: string | null;
  status: RequestStepStatus; actedAt: TDate | null; comment: string | null; signatureKey: string | null;
  actedByFirstName: string | null; actedByLastName: string | null;
}
export interface RequestEvent<TDate = string> {
  action: string; detail: Record<string, unknown>; createdAt: TDate; firstName: string | null; lastName: string | null;
}
/** Everything the request screen and the printed form need. */
export interface RequestDetail<TDate = string> extends RequestListItem<TDate> {
  requesterId: string; closedAt: TDate | null; hrData: RequestHrData; fulfilData: RequestFulfilData;
  formCode: string | null; brand: RequestBrand; fields: RequestFieldDef[]; projectName: string | null;
  steps: RequestStepRecord<TDate>[]; events: RequestEvent<TDate>[];
  /** The active step the caller may act on, if any. */
  canAct: { stepId: string; action: RequestChainAction } | null;
  canEditHr: boolean; canEdit: boolean;
}

export interface EmployeeProfile {
  userId: string; employeeNo: string | null; designation: string | null; department: string | null;
  trade: string | null; joinDate: string | null; mobile: string | null;
}
/** A company role assigned by email; `userId` is the active account with that email, if one exists yet. */
export interface RequestRoleHolder { roleKey: string; email: string; userId: string | null }
export interface RequestRoleHolders { roles: Record<string, string>; holders: RequestRoleHolder[] }
export interface RequestProjectDirector { userId: string; firstName: string; lastName: string }
