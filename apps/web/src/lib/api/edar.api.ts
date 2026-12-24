import { apiGet, apiPatch, apiPost, apiPut } from './client';
import { presignedUpload } from './storage-upload';
import type {
  CompanyRole, EdarAction, EdarDashboard, EdarDrawingReview, EdarProjectSettings, EdarConsultantCode,
} from '@engineeringos/types';

// Engineering Drawing Assurance & Release (EDAR): the M4 engineering review inside the Projects Documents Hub.
const base = (projectId: string) => `/projects/${projectId}/engineering-review`;

export interface EdarCommentInput {
  text: string;
  scope: 'drawing' | 'package';
  drawingId?: string;
  drawingIds?: string[];
  packageLabel?: string;
  pageRef?: string;
  locationRef?: string;
  discipline?: string;
  requiredAction?: string;
}

export interface EdarPerson { id: string; name: string; companyRole: CompanyRole }

export const getEdarSettings = (projectId: string) => apiGet<EdarProjectSettings>(`${base(projectId)}/settings`);
export const updateEdarSettings = (projectId: string, patch: Partial<EdarProjectSettings>) => apiPut<EdarProjectSettings>(`${base(projectId)}/settings`, patch);
export const getEdarDashboard = (projectId: string) => apiGet<EdarDashboard>(`${base(projectId)}/dashboard`);
export const getEdarPeople = (projectId: string) => apiGet<{ reviewers: EdarPerson[]; engineers: EdarPerson[] }>(`${base(projectId)}/people`);
export const getDrawingReview = (projectId: string, drawingId: string) => apiGet<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}`);

export const submitForEngineeringReview = (projectId: string, body: {
  drawingIds: string[]; consultantCode: EdarConsultantCode; note?: string; packageLabel?: string; comments?: EdarCommentInput[];
}) => apiPost<{ submitted: number; drawingIds: string[]; commentRefs: string[] }>(`${base(projectId)}/submit`, body);

export const registerEdarComments = (projectId: string, comments: EdarCommentInput[], packageLabel?: string) =>
  apiPost<{ commentRefs: string[] }>(`${base(projectId)}/comments`, { comments, packageLabel });

export const startEngineeringReview = (projectId: string, drawingId: string) => apiPost<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/start`, {});
export const setEdarReviewer = (projectId: string, drawingId: string, reviewerId: string) => apiPatch<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/reviewer`, { reviewerId });
export const releaseDrawing = (projectId: string, drawingId: string, note?: string) => apiPost<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/release`, { note });
export const holdDrawing = (projectId: string, drawingId: string, reason: string, clarification?: string) => apiPost<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/hold`, { reason, clarification });
export const resumeDrawing = (projectId: string, drawingId: string, note?: string) => apiPost<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/resume`, { note });
export const reopenDrawing = (projectId: string, drawingId: string, reason: string) => apiPost<EdarDrawingReview>(`${base(projectId)}/drawings/${drawingId}/reopen`, { reason });

export const assignEdarActions = (projectId: string, body: {
  applicabilityIds: string[]; assignedTo: string; instructions?: string; dueDate?: string; requiresDrawingChange?: boolean; requiresExternalApproval?: boolean; discipline?: string;
}) => apiPost<{ assigned: number }>(`${base(projectId)}/actions/assign`, body);
export const respondToEdarAction = (projectId: string, actionId: string, responseText: string, submitForVerification: boolean) =>
  apiPost<EdarAction>(`${base(projectId)}/actions/${actionId}/respond`, { responseText, submitForVerification });
export const verifyEdarAction = (projectId: string, actionId: string, decision: 'accept' | 'return', note?: string) =>
  apiPost<EdarAction>(`${base(projectId)}/actions/${actionId}/verify`, { decision, note });
export const closeEdarActionNoChange = (projectId: string, actionId: string, justification: string) =>
  apiPost<EdarAction>(`${base(projectId)}/actions/${actionId}/close-no-change`, { justification });
export const setEdarExternalApproval = (projectId: string, actionId: string, status: 'PENDING' | 'OBTAINED' | 'NOT_REQUIRED', ref?: string) =>
  apiPost<EdarAction>(`${base(projectId)}/actions/${actionId}/external-approval`, { status, ref });

export async function uploadEdarEvidence(projectId: string, actionId: string, file: File, kind: 'revised_drawing' | 'supporting'): Promise<EdarAction> {
  return presignedUpload(file, {
    requestUrl: () => apiPost<{ uploadUrl: string; storageKey: string }>(`${base(projectId)}/actions/${actionId}/evidence-upload-url`, { filename: file.name }),
    register: (storageKey) => apiPost<EdarAction>(`${base(projectId)}/actions/${actionId}/evidence`, { storageKey, filename: file.name, kind }),
  });
}
export const getEdarEvidenceUrl = (projectId: string, evidenceId: string) => apiGet<{ url: string; expiresInSeconds: number }>(`${base(projectId)}/evidence/${evidenceId}/url`);

// Bulk engineering decisions from the register (reviewers). Each drawing is checked on its own by the server.
export type EdarBulkAction = 'start' | 'release' | 'hold' | 'resume';
export const bulkEngineeringReview = (projectId: string, drawingIds: string[], action: EdarBulkAction, reason?: string, note?: string) =>
  apiPost<{ done: number; results: { drawingId: string; ok: boolean; status: string | null; error?: string }[] }>(`${base(projectId)}/bulk`, { drawingIds, action, reason, note });
