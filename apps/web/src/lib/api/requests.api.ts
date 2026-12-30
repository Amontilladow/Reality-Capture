import { apiDownload, apiFetchBlob, apiGet, apiPost, apiPatch, apiPut, apiDelete } from './client';
import type {
  EmployeeProfile, InboxRequestListItem, MyRequestListItem, RequestDetail, RequestFieldDef, RequestChainEntry, RequestHrData, RequestKind,
  RequestListItem, RequestProjectDirector, RequestRoleHolders, RequestStatus, RequestType,
} from '@engineeringos/types';

// Company requests: leave, IT service and any future type the administrator adds. The shapes live in
// @engineeringos/types (request.types.ts), shared with the API; the names below are this client's own.
export type {
  EmployeeProfile, RequestData, RequestDetail, RequestEmployeeSnapshot, RequestFulfilData, RequestHrData, RequestKind, RequestRoleHolders as RoleHolders,
  RequestStatus, RequestStepRecord as RequestStep, RequestType,
} from '@engineeringos/types';
export type FieldDef = RequestFieldDef;
export type ChainEntry = RequestChainEntry;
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
/** A row of either list: "My requests" adds closedAt and waitingFor, the approvals inbox adds the step waiting for the caller. */
export type RequestSummary = RequestListItem
  & Partial<Pick<MyRequestListItem, 'closedAt' | 'waitingFor'>>
  & Partial<Pick<InboxRequestListItem, 'stepId' | 'stepLabel' | 'stepAction'>>;

export const getRequestMeta = () => apiGet<RequestMeta>('/requests/meta');
export const listMyRequests = (team?: string) => apiGet<MyRequestListItem[]>(`/requests/mine${team ? `?team=${team}` : ''}`);
export const getRequestInbox = (team?: string) => apiGet<InboxRequestListItem[]>(`/requests/inbox${team ? `?team=${team}` : ''}`);
export const listAllRequests = (team?: string) => apiGet<MyRequestListItem[]>(`/requests/all${team ? `?team=${team}` : ''}`);
export const getRequest = (id: string) => apiGet<RequestDetail>(`/requests/${id}`);
export const createRequest = (body: { typeSlug: string; projectId?: string | null; data: Record<string, unknown> }) => apiPost<RequestDetail>('/requests', body);
export const editRequest = (id: string, data: Record<string, unknown>) => apiPatch<RequestDetail>(`/requests/${id}`, { data });
export const cancelRequest = (id: string) => apiPost<RequestDetail>(`/requests/${id}/cancel`);
export const decideRequest = (id: string, stepId: string, decision: 'approve' | 'reject', body: { comment?: string; fulfilNotes?: string }) =>
  apiPost<RequestDetail>(`/requests/${id}/steps/${stepId}/${decision}`, body);
export const saveHrData = (id: string, hr: RequestHrData) => apiPatch<RequestDetail>(`/requests/${id}/hr`, { hr });

export const getSignature = () => apiGet<{ dataUrl: string } | null>('/requests/signature');
export const saveSignature = (dataUrl: string) => apiPut<{ dataUrl: string } | null>('/requests/signature', { dataUrl });
export const removeSignature = () => apiDelete<{ removed: boolean }>('/requests/signature');

export const getRoleHolders = () => apiGet<RequestRoleHolders>('/requests/admin/roles');
export const setRoleHolders = (roleKey: string, emails: string[]) => apiPut<{ roleKey: string; emails: string[] }>(`/requests/admin/roles/${roleKey}`, { emails });
export const getProjectDirectors = (projectId: string) => apiGet<RequestProjectDirector[]>(`/requests/admin/projects/${projectId}/directors`);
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
