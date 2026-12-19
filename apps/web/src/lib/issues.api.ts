import axios from 'axios';
import type {
  Issue, IssueActivity, IssueViewerActions, IssueType, IssuePriority, IssueStatus, IssueDiscipline, IssueCategory, IssueReminder,
} from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiDelete, apiDownload, apiDownloadPost } from './api';

export interface IssueListItem extends Issue {
  createdByName?: string;
  assignedToName?: string;
  assignedToAvatar?: string;
  locationName?: string;
  buildingName?: string;
  levelName?: string;
}

export interface IssueDetailItem extends IssueListItem {
  viewerActions?: IssueViewerActions;
  elementType?: string;
  elementName?: string;
  elementGuid?: string;
  elementModelId?: string;
  screenshotUrl?: string;
}

export interface IssueSummary {
  total: number;
  open: number;
  // Not yet resolved, closed or void (the Issues list's Open view).
  active?: number;
  inProgress: number;
  resolved: number;
  closed: number;
  critical: number;
  overdue: number;
  createdThisWeek: number;
  closedThisWeek: number;
}

export interface IssueFilters {
  status?: string;
  priority?: string;
  issueType?: string;
  assignedTo?: string;
  discipline?: string;
  dateFrom?: string;
  dateTo?: string;
  overdue?: boolean;
  myIssues?: boolean;
  openOnly?: boolean;
  search?: string;
  page?: number;
  perPage?: number;
}

export function listIssues(projectId: string, filters?: IssueFilters) {
  return apiGetWithMeta<IssueListItem[]>(`/projects/${projectId}/issues`, { params: filters });
}

export function getIssueSummary(projectId: string) {
  return apiGet<IssueSummary>(`/projects/${projectId}/issues/summary`);
}

export function getIssue(projectId: string, issueId: string) {
  return apiGet<IssueDetailItem>(`/projects/${projectId}/issues/${issueId}`);
}

export interface CreateIssuePayload {
  issueType: IssueType;
  title: string;
  description?: string;
  priority?: IssuePriority;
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
  // Required on create: matches CreateIssueDto.deadline (API-level only;
  // the DB column stays nullable for pre-existing rows).
  deadline: string;
  drawingId?: string;
  posXNorm?: number;
  posYNorm?: number;
  modelId?: string;
  cameraPosX?: number;
  cameraPosY?: number;
  cameraPosZ?: number;
  cameraTargetX?: number;
  cameraTargetY?: number;
  cameraTargetZ?: number;
  screenshotStorageKey?: string;
}

export function createIssue(projectId: string, payload: CreateIssuePayload) {
  return apiPost<Issue>(`/projects/${projectId}/issues`, payload);
}

export function getIssueScreenshotUploadUrl(projectId: string) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/issues/screenshot-upload-url`,
    {},
  );
}

// Uploads a data URL (from BimViewerHandle.getScreenshotDataUrl()) as a
// view-state screenshot and returns its storage key, ready to pass as
// CreateIssuePayload.screenshotStorageKey. Returns null on any failure;
// a screenshot is a nice-to-have, never worth blocking issue creation over.
export async function uploadIssueScreenshot(projectId: string, dataUrl: string): Promise<string | null> {
  try {
    const { uploadUrl, storageKey } = await getIssueScreenshotUploadUrl(projectId);
    const blob = await (await fetch(dataUrl)).blob();
    await axios.put(uploadUrl, blob, { headers: { 'Content-Type': 'image/png' } });
    return storageKey;
  } catch {
    return null;
  }
}

export interface UpdateIssuePayload {
  title?: string;
  description?: string;
  priority?: IssuePriority;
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

export function updateIssue(projectId: string, issueId: string, payload: UpdateIssuePayload) {
  return apiPatch<Issue>(`/projects/${projectId}/issues/${issueId}`, payload);
}

export function deleteIssue(projectId: string, issueId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/issues/${issueId}`);
}

// Only the issue's creator (or an admin) may call this; see
// IssuesService.close() on the backend. The generic updateIssue() above can
// no longer transition an issue to 'closed' at all.
export function closeIssue(projectId: string, issueId: string) {
  return apiPost<Issue>(`/projects/${projectId}/issues/${issueId}/close`, {});
}

// ── Export (PDF/XLS, single server-side pipeline) ────────────────────────
export function downloadIssuePdf(projectId: string, issueId: string, filename: string) {
  return apiDownload(`/projects/${projectId}/issues/${issueId}/pdf`, filename);
}

export function downloadIssueXls(projectId: string, issueId: string, filename: string) {
  return apiDownload(`/projects/${projectId}/issues/${issueId}/xls`, filename);
}

// ══════════════════════════════════════════════════════════════════════
// Ticket 2b: workflow actions
// ══════════════════════════════════════════════════════════════════════

// ── Forward (reassign) ──────────────────────────────────────────────────
export function forwardIssue(projectId: string, issueId: string, payload: { toUserId: string; comment?: string }) {
  return apiPost<Issue>(`/projects/${projectId}/issues/${issueId}/forward`, payload);
}

// ── Admin force-status (manager/admin only; gated in the UI via
// isIssueManager(), enforced server-side by @Roles) ─────────────────────
export function forceIssueStatus(projectId: string, issueId: string, status: IssueStatus) {
  return apiPatch<Issue>(`/projects/${projectId}/issues/${issueId}/force-status`, { status });
}

// ── Bulk close ────────────────────────────────────────────────────────
// Only closes the issues in the selection the caller created (or, for an
// admin, all of them): `skipped` counts the rest of the selection so the
// UI can tell the user some of their picks weren't theirs to close.
export interface BulkCloseResult {
  closed: number;
  issueIds: string[];
  skipped: number;
}

export function bulkCloseIssues(projectId: string, issueIds: string[]) {
  return apiPost<BulkCloseResult>(`/projects/${projectId}/issues/bulk-close`, { issueIds });
}

export function bulkDeleteIssues(projectId: string, issueIds: string[]) {
  return apiPost<{ deleted: number; failed: number }>(`/projects/${projectId}/issues/bulk-delete`, { ids: issueIds });
}

// ── Bulk export; one combined file for every selected issue (a single
// merged PDF, or a single workbook with one sheet per issue), same
// per-issue content as downloadIssuePdf()/downloadIssueXls() above.
export function bulkDownloadIssuesPdf(projectId: string, issueIds: string[], filename: string) {
  return apiDownloadPost(`/projects/${projectId}/issues/bulk-export/pdf`, { issueIds }, filename);
}

export function bulkDownloadIssuesXls(projectId: string, issueIds: string[], filename: string) {
  return apiDownloadPost(`/projects/${projectId}/issues/bulk-export/xls`, { issueIds }, filename);
}

// ── Reminders (manager/admin only for the two send endpoints) ──────────
export type IssueReminderRow = IssueReminder & {
  sentByName?: string;
  sentToName?: string;
  issueNumber?: string;
  issueTitle?: string;
};

export function listReminders(projectId: string, query?: { page?: number; perPage?: number }) {
  return apiGetWithMeta<IssueReminderRow[]>(`/projects/${projectId}/issues/reminders`, { params: query });
}

// ── Scheduled reminders (per-issue, open to anyone who can view the
// issue; unlike the admin-only, immediate reminders above) ────────────
export interface PendingIssueReminder {
  id: string;
  message: string;
  scheduledFor: string;
  sentTo?: string;
  sentToName?: string;
}

export function scheduleIssueReminder(projectId: string, issueId: string, payload: { scheduledFor: string; message: string }) {
  return apiPost<PendingIssueReminder>(`/projects/${projectId}/issues/${issueId}/schedule-reminder`, payload);
}

export function listPendingIssueReminders(projectId: string, issueId: string) {
  return apiGet<PendingIssueReminder[]>(`/projects/${projectId}/issues/${issueId}/scheduled-reminders`);
}

export function cancelIssueReminder(projectId: string, issueId: string, reminderId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/issues/${issueId}/scheduled-reminders/${reminderId}`);
}

export function broadcastReminder(projectId: string, message: string) {
  return apiPost<{ remindersSent: number }>(`/projects/${projectId}/issues/reminders/broadcast`, { message });
}

export function sendUserReminder(projectId: string, userId: string, message: string) {
  return apiPost<{ remindersSent: number }>(`/projects/${projectId}/issues/reminders/user`, { userId, message });
}

export function warnUser(projectId: string, userId: string) {
  return apiPost<{ warned: number }>(`/projects/${projectId}/issues/warn-user`, { userId });
}

// ── Attachments (presigned-PUT, same shape as uploadDrawing() in
// drawings.api.ts) ───────────────────────────────────────────────────────
export function getIssueAttachmentUploadUrl(projectId: string, issueId: string, filename: string, sizeBytes: number) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/issues/${issueId}/attachments/upload-url`,
    { filename, sizeBytes },
  );
}

export function addIssueAttachment(
  projectId: string,
  issueId: string,
  payload: { storageKey: string; filename: string; sizeBytes: number; comment?: string },
) {
  return apiPost<IssueActivity>(`/projects/${projectId}/issues/${issueId}/attachments`, payload);
}

// Full client-side flow: request the presigned URL, PUT the file straight
// to storage, then register it as an issue_activities row.
export async function uploadIssueAttachment(
  projectId: string,
  issueId: string,
  file: File,
  comment?: string,
): Promise<IssueActivity> {
  const { uploadUrl, storageKey } = await getIssueAttachmentUploadUrl(projectId, issueId, file.name, file.size);
  await axios.put(uploadUrl, file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  return addIssueAttachment(projectId, issueId, { storageKey, filename: file.name, sizeBytes: file.size, comment });
}

export function getActivities(projectId: string, issueId: string) {
  return apiGet<(IssueActivity & { performedByName?: string; avatarUrl?: string })[]>(
    `/projects/${projectId}/issues/${issueId}/activities`,
  );
}

export function addComment(projectId: string, issueId: string, content: string) {
  return apiPost<IssueActivity>(`/projects/${projectId}/issues/${issueId}/activities`, {
    activityType: 'comment',
    content,
  });
}

export function addEvidenceCapture(projectId: string, issueId: string, captureId: string, caption?: string) {
  return apiPost<unknown>(`/projects/${projectId}/issues/${issueId}/captures`, { captureId, caption });
}

export interface IssueEvidence {
  id: string;
  captureId: string;
  isPrimary: boolean;
  caption?: string;
  createdAt: string;
  captureType: string;
  capturedAt: string;
  title?: string;
  addedByName: string;
  thumbnailUrl?: string;
}

// F5: the evidence list IssueDetail.tsx reads to gate the Close button
// client-side; close()/forceStatus()/bulkClose() enforce the real
// requirement server-side regardless of what this shows.
export function getIssueEvidence(projectId: string, issueId: string) {
  return apiGet<IssueEvidence[]>(`/projects/${projectId}/issues/${issueId}/evidence`);
}

// ── Closure loop: assignee submits, creator verifies ────────────────────
export function submitCorrectiveAction(projectId: string, issueId: string, payload: { action: string; comment?: string }) {
  return apiPost<Issue>(`/projects/${projectId}/issues/${issueId}/submit-corrective-action`, payload);
}

export function verifyIssue(projectId: string, issueId: string, payload: { decision: 'resolve' | 'reopen'; comment?: string }) {
  return apiPost<Issue>(`/projects/${projectId}/issues/${issueId}/verify`, payload);
}
