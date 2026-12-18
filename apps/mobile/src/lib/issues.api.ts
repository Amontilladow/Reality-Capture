import * as FileSystem from 'expo-file-system';
import type { Issue, IssueActivity } from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost } from './api';
import type { CreateIssueBody } from './issues/issueDraft';
import type { IssueListParams } from './issues/issueFilters';

// The existing M4OS issue API. Access is decided by the server for the signed-in user.
export type IssueDetail = Issue & { viewerActions?: unknown };

export const getIssue = (projectId: string, issueId: string) => apiGet<IssueDetail>(`/projects/${projectId}/issues/${issueId}`);
export const getIssueActivities = (projectId: string, issueId: string) => apiGet<IssueActivity[]>(`/projects/${projectId}/issues/${issueId}/activities`);

export const listIssues = (projectId: string, params: IssueListParams) =>
  apiGetWithMeta<Issue[]>(`/projects/${projectId}/issues`, { params });

export const createIssue = (projectId: string, body: CreateIssueBody | Record<string, unknown>) =>
  apiPost<Issue>(`/projects/${projectId}/issues`, body);

export const addIssueComment = (projectId: string, issueId: string, content: string) =>
  apiPost<IssueActivity>(`/projects/${projectId}/issues/${issueId}/activities`, { activityType: 'comment', content });

/** Photo flow used by the issue API: get a storage URL, PUT the file, then register it on the issue. */
export async function attachIssuePhoto(projectId: string, issueId: string, localUri: string, sizeBytes: number, comment?: string) {
  const filename = localUri.split('/').pop() ?? `photo-${Date.now()}.jpg`;
  const { uploadUrl, storageKey } = await apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/issues/${issueId}/attachments/upload-url`,
    { filename, sizeBytes },
  );
  // The storage URL is signed for this content type.
  const res = await FileSystem.uploadAsync(uploadUrl, localUri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Photo upload failed (HTTP ${res.status})`);
  await apiPost(`/projects/${projectId}/issues/${issueId}/attachments`, { storageKey, filename, sizeBytes, ...(comment ? { comment } : {}) });
}
