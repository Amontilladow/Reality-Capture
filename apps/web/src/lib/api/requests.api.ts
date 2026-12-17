import { apiDownload, apiFetchBlob, apiGet, apiPost, apiPatch, apiPut, apiDelete } from './client';

// Form payloads are shaped by the request type's field catalogue, so their keys are dynamic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = Record<string, any>;

// Company requests: leave, IT service and any future type the administrator adds.
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'closed' | 'cancelled';
export type RequestKind = 'leave' | 'it' | 'generic';
export interface FieldDef { key: string; label: string; type: 'text' | 'textarea' | 'date' | 'number' | 'select' | 'checkbox'; required?: boolean; options?: string[] }
export interface ChainEntry { role: string; label: string; action: 'approve' | 'hr_review' | 'fulfil'; optional?: boolean }
export interface RequestType { id: string; slug: string; name: string; kind: RequestKind; formCode: string | null; brand: 'm4' | 'mfour'; fields: FieldDef[]; chain: ChainEntry[]; isActive: boolean }
export interface RequestMeta {
  types: RequestType[];
  leaveTypes: string[];
  itItems: Record<string, { group: 'software' | 'hardware'; label: string; legacy?: boolean }>;
  itBundles: Record<string, { label: string; items: string[] }>;
  /** Company roles the signed-in user holds (e.g. hr_manager), by email. */
  myRoles: string[];
  /** Responsible teams for IT requests (the discipline, not the site). */
  teams: Record<string, string>;
}
export interface RequestSummary {
  id: string; number: number; status: RequestStatus; projectId: string | null; submittedAt: string; closedAt: string | null;
  data: Loose; typeSlug: string; typeName: string; typeKind: RequestKind;
  waitingFor?: string | null; requesterFirstName?: string; requesterLastName?: string; stepId?: string; stepLabel?: string; stepAction?: string;
}
export interface RequestStep {
  id: string; seq: number; roleKey: string; label: string; action: 'approve' | 'hr_review' | 'fulfil'; userId: string | null;
  status: 'waiting' | 'active' | 'done' | 'rejected' | 'skipped'; actedAt: string | null; comment: string | null;
  actedByFirstName?: string | null; actedByLastName?: string | null;
}
export interface RequestDetail extends Omit<RequestSummary, 'waitingFor'> {
  requesterId: string; requesterFirstName: string; requesterLastName: string; projectName: string | null; formCode: string | null; brand: 'm4' | 'mfour';
  hrData: Loose; fulfilData: Loose; fields: FieldDef[];
  steps: RequestStep[]; events: { action: string; detail: Loose; createdAt: string; firstName: string | null; lastName: string | null }[];
  canAct: { stepId: string; action: string } | null; canEditHr: boolean; canEdit: boolean;
}
export interface EmployeeProfile { userId: string; employeeNo: string | null; designation: string | null; department: string | null; trade: string | null; joinDate: string | null; mobile: string | null }
export interface RoleHolders { roles: Record<string, string>; holders: { roleKey: string; email: string; userId: string | null }[] }

export const getRequestMeta = () => apiGet<RequestMeta>('/requests/meta');
export const listMyRequests = (team?: string) => apiGet<RequestSummary[]>(`/requests/mine${team ? `?team=${team}` : ''}`);
export const getRequestInbox = (team?: string) => apiGet<RequestSummary[]>(`/requests/inbox${team ? `?team=${team}` : ''}`);
export const getRequest = (id: string) => apiGet<RequestDetail>(`/requests/${id}`);
export const createRequest = (body: { typeSlug: string; projectId?: string | null; data: Record<string, unknown> }) => apiPost<RequestDetail>('/requests', body);
export const editRequest = (id: string, data: Record<string, unknown>) => apiPatch<RequestDetail>(`/requests/${id}`, { data });
export const cancelRequest = (id: string) => apiPost<RequestDetail>(`/requests/${id}/cancel`);
export const decideRequest = (id: string, stepId: string, decision: 'approve' | 'reject', body: { comment?: string; fulfilNotes?: string }) =>
  apiPost<RequestDetail>(`/requests/${id}/steps/${stepId}/${decision}`, body);
export const saveHrData = (id: string, hr: Record<string, unknown>) => apiPatch<RequestDetail>(`/requests/${id}/hr`, { hr });

export const getSignature = () => apiGet<{ dataUrl: string } | null>('/requests/signature');
export const saveSignature = (dataUrl: string) => apiPut<{ dataUrl: string } | null>('/requests/signature', { dataUrl });
export const removeSignature = () => apiDelete<{ removed: boolean }>('/requests/signature');

export const getRoleHolders = () => apiGet<RoleHolders>('/requests/admin/roles');
export const setRoleHolders = (roleKey: string, emails: string[]) => apiPut<{ roleKey: string; emails: string[] }>(`/requests/admin/roles/${roleKey}`, { emails });
export const getProjectDirectors = (projectId: string) => apiGet<{ userId: string }[]>(`/requests/admin/projects/${projectId}/directors`);
export const setProjectDirectors = (projectId: string, userIds: string[]) => apiPut<{ userIds: string[] }>(`/requests/admin/projects/${projectId}/directors`, { userIds });
export const getEmployeeProfile = (userId: string) => apiGet<EmployeeProfile | null>(`/requests/profiles/${userId}`);
export const saveEmployeeProfile = (userId: string, body: Partial<Omit<EmployeeProfile, 'userId'>>) => apiPut<EmployeeProfile>(`/requests/profiles/${userId}`, body);

export const STATUS_LABEL: Record<RequestStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', closed: 'Completed', cancelled: 'Cancelled' };
export const STATUS_TONE = { pending: 'warning', approved: 'success', rejected: 'danger', closed: 'success', cancelled: 'neutral' } as const;
export const requestRef = (r: { typeKind: RequestKind; number: number }) => `${r.typeKind === 'leave' ? 'LV' : r.typeKind === 'it' ? 'IT' : 'RQ'}-${String(r.number).padStart(4, '0')}`;

/** The official printed form (leave application, IT service request…), with the signatures collected so far. */
export const downloadRequestPdf = (r: { id: string; number: number; typeKind: RequestKind }) =>
  apiDownload(`/requests/${r.id}/pdf`, `${requestRef(r)}.pdf`);

/** The same PDF the download button saves, fetched for the in-page preview. */
export const fetchRequestPdf = (id: string) => apiFetchBlob(`/requests/${id}/pdf`);
