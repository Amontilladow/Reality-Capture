import type { Issue, IssueActivity } from '@engineeringos/types';
import { apiGet } from './api';

// The existing M4OS issue API, read only. Access is decided by the server for the signed-in user.
export type IssueDetail = Issue & { viewerActions?: unknown };

export const getIssue = (projectId: string, issueId: string) => apiGet<IssueDetail>(`/projects/${projectId}/issues/${issueId}`);
export const getIssueActivities = (projectId: string, issueId: string) => apiGet<IssueActivity[]>(`/projects/${projectId}/issues/${issueId}/activities`);
