import type { RfiDiscipline } from '@engineeringos/types';
import type {
  Rfi, RfiAttachmentKind, RfiDocumentType, ProjectOrganizationSlot, RfiSummary, RfiListQuery,
  CreateRfiInput, UpdateRfiInput,
} from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiDelete } from './client';
import { presignedUpload } from './storage-upload';

// A row of GET /projects/:projectId/rfis: the RFI plus the notice-letter
// fields the list carries (both absent when no letter exists yet), which
// drive the RfisPage "Notice" column without a per-row request.
export type RfiListItem = Rfi & {
  noticeLetterStatus?: 'draft' | 'shared';
  noticeLetterSharedAt?: string;
};

export type { RfiSummary } from '@engineeringos/types';

/** The query GET /projects/:projectId/rfis reads; defined once in @engineeringos/types. */
export type RfiFilters = RfiListQuery;

export function listRfis(projectId: string, filters?: RfiFilters) {
  return apiGetWithMeta<RfiListItem[]>(`/projects/${projectId}/rfis`, { params: filters });
}

export function getRfiSummary(projectId: string, view?: 'main' | 'subcontractor') {
  return apiGet<RfiSummary>(`/projects/${projectId}/rfis/summary`, { params: { view } });
}

export function getRfi(projectId: string, rfiId: string) {
  return apiGet<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}`);
}

/**
 * Body of POST /projects/:projectId/rfis; defined once in @engineeringos/types (CreateRfiDto implements it).
 * The web app sends the impact levels, never the legacy costImpact/timeImpact booleans. The
 * Subcontractor's-RFIs window sends raisedByOrganizationSlot 'subcontractor'; the server re-derives it
 * from the caller's project role regardless.
 */
export type CreateRfiPayload = Omit<CreateRfiInput, 'costImpact' | 'timeImpact'>;

export function createRfi(projectId: string, payload: CreateRfiPayload) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis`, payload);
}

/**
 * Body of PATCH /projects/:projectId/rfis/:id; defined once in @engineeringos/types (UpdateRfiDto implements it).
 * No status here: PATCH takes only 'void' (one way, never for a closed RFI), which this app does not offer.
 * Other changes go through the workflow endpoints below; closing is final and a closed RFI can never be reopened.
 */
export type UpdateRfiPayload = Omit<UpdateRfiInput, 'status' | 'costImpact' | 'timeImpact'>;

export function updateRfi(projectId: string, rfiId: string, payload: UpdateRfiPayload) {
  return apiPatch<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}`, payload);
}

export function deleteRfi(projectId: string, rfiId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/rfis/${rfiId}`);
}

export function bulkDeleteRfis(projectId: string, rfiIds: string[]) {
  return apiPost<{ deleted: number; failed: number }>(`/projects/${projectId}/rfis/bulk-delete`, { ids: rfiIds });
}

// ── Workflow ──────────────────────────────────────────────────────────────
export function submitRfi(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/submit`);
}

export function requestClarification(projectId: string, rfiId: string, reason: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/request-clarification`, { reason });
}

export function respondToRfi(projectId: string, rfiId: string, answer: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/respond`, { answer });
}

export function submitRfiForReview(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/submit-for-review`);
}

export function decideRfiReview(
  projectId: string,
  rfiId: string,
  payload: { decision: 'approved' | 'rejected'; comment?: string; organizationSlot?: ProjectOrganizationSlot },
) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/decide-review`, payload);
}

// ── Drawing impact follow-up ─────────────────────────────────────────────
export function markRfiDrawingApplied(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/drawing-update/mark-applied`);
}

export function markRfiDrawingNotApplied(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/drawing-update/mark-not-applied`);
}

export function markRfiDrawingSentToSite(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/drawing-update/mark-sent-to-site`);
}

export function markRfiDrawingNotSentToSite(projectId: string, rfiId: string) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/drawing-update/mark-not-sent-to-site`);
}

export function remindRfiDrawingUpdate(projectId: string, rfiId: string) {
  return apiPost<{ message: string }>(`/projects/${projectId}/rfis/${rfiId}/remind-drawing-update`);
}

export function closeRfi(projectId: string, rfiId: string, payload?: { organizationSlot?: ProjectOrganizationSlot }) {
  return apiPost<RfiListItem>(`/projects/${projectId}/rfis/${rfiId}/close`, payload);
}

// ── Comments ──────────────────────────────────────────────────────────────
export interface RfiComment {
  id: string;
  rfiId: string;
  companyId: string;
  userId: string;
  userName?: string;
  organizationSlot?: ProjectOrganizationSlot;
  body: string;
  createdAt: string;
}

export function addRfiComment(
  projectId: string,
  rfiId: string,
  payload: { body: string; organizationSlot?: ProjectOrganizationSlot },
) {
  return apiPost<RfiComment>(`/projects/${projectId}/rfis/${rfiId}/comments`, payload);
}

export function getRfiComments(projectId: string, rfiId: string) {
  return apiGet<RfiComment[]>(`/projects/${projectId}/rfis/${rfiId}/comments`);
}

// ── Attachments (presigned-PUT, same shape as issues.api.ts's) ────────────
export interface RfiAttachment {
  id: string;
  rfiId: string;
  storageKey: string;
  filename: string;
  sizeBytes: number | string;
  uploadedBy: string;
  uploadedByName?: string;
  uploadedAt: string;
  attachmentReadUrl?: string;
  kind?: RfiAttachmentKind;
  documentType?: RfiDocumentType;
  documentTypeOther?: string;
  revision?: string;
  description?: string;
  commentId?: string;
}

export function getRfiAttachmentUploadUrl(projectId: string, rfiId: string, filename: string, sizeBytes: number) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/rfis/${rfiId}/attachments/upload-url`,
    { filename, sizeBytes },
  );
}

export interface AddRfiAttachmentPayload {
  storageKey: string;
  filename: string;
  sizeBytes: number;
  kind?: RfiAttachmentKind;
  documentType?: RfiDocumentType;
  documentTypeOther?: string;
  revision?: string;
  description?: string;
  commentId?: string;
}

export function addRfiAttachment(projectId: string, rfiId: string, payload: AddRfiAttachmentPayload) {
  return apiPost<RfiAttachment>(`/projects/${projectId}/rfis/${rfiId}/attachments`, payload);
}

export function getRfiAttachments(projectId: string, rfiId: string) {
  return apiGet<RfiAttachment[]>(`/projects/${projectId}/rfis/${rfiId}/attachments`);
}

export function deleteRfiAttachment(projectId: string, rfiId: string, attachmentId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/rfis/${rfiId}/attachments/${attachmentId}`);
}

// Full client-side flow: request the presigned URL, PUT the file straight
// to storage, then register it as an rfi_attachments row. `extra` carries
// the optional kind/documentType/etc. fields.
export async function uploadRfiAttachment(
  projectId: string,
  rfiId: string,
  file: File,
  extra?: Omit<AddRfiAttachmentPayload, 'storageKey' | 'filename' | 'sizeBytes'>,
): Promise<RfiAttachment> {
  return presignedUpload(file, {
    requestUrl: () => getRfiAttachmentUploadUrl(projectId, rfiId, file.name, file.size),
    register: (storageKey) => addRfiAttachment(projectId, rfiId, { storageKey, filename: file.name, sizeBytes: file.size, ...extra }),
  });
}

export interface RfiFileFields {
  reference?: string;
  subject?: string;
  question?: string;
  discipline?: RfiDiscipline;
  answer?: string;
  dueDate?: string;
}

/** Uploads an RFI or reply file for reading only; answers with the fields found in it. */
export function readRfiFile(projectId: string, file: File, kind: 'query' | 'reply'): Promise<RfiFileFields> {
  return presignedUpload(file, {
    requestUrl: () => apiPost<{ uploadUrl: string; storageKey: string }>(`/projects/${projectId}/rfis/read-file/upload-url`, { filename: file.name, sizeBytes: file.size }),
    register: (storageKey) => apiPost<RfiFileFields>(`/projects/${projectId}/rfis/read-file`, { storageKey, filename: file.name, kind }),
  });
}
