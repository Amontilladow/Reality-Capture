import type { QaqcRecordType } from './qaqc-roles';
import type { RfiDiscipline } from './rfi.types';

export type QaqcPriority = 'critical' | 'high' | 'medium' | 'low';
// Two-step close: 'open' (issued, awaiting a response) -> 'pending_confirmation'
// (responded, awaiting QAQC's confirmation) -> 'closed' (QAQC confirmed,
// terminal) or 'reopened' (QAQC rejected the response; can be responded
// to again, functionally like 'open').
export type QaqcStatus = 'open' | 'pending_confirmation' | 'closed' | 'reopened';
export type QaqcAttachmentKind = 'issue' | 'response';

/** One QA/QC record (NCR, SOR, WIR or MIR) with its joined names, as the API sends it. */
export interface QaqcRecord {
  id: string;
  companyId: string;
  projectId: string;
  recordType: QaqcRecordType;
  recordNumber?: string;
  subject: string;
  description: string;
  discipline: RfiDiscipline;
  disciplineOther?: string;
  priority: QaqcPriority;
  status: QaqcStatus;
  locationId?: string;
  locationName?: string;
  assignedTo?: string;
  assignedToName?: string;
  dueDate?: string;
  response?: string;
  respondedBy?: string;
  respondedByName?: string;
  respondedAt?: string;
  confirmationComment?: string;
  issuedBy: string;
  issuedByName?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  confirmedAt?: string;
  createdAt: string;
  updatedAt: string;
}
