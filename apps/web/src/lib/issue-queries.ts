import type { QueryClient } from '@tanstack/react-query';

// React Query keys for issues, in one place so a mutation refreshes the same
// set of queries whichever screen it runs from. List keys add filters after
// the project id; invalidating issueKeys.lists(projectId) covers them all.
// Pages read projectId from the route, so the keys accept it unresolved.
export const issueKeys = {
  lists: (projectId: string | undefined) => ['issues', projectId] as const,
  summary: (projectId: string | undefined) => ['issue-summary', projectId] as const,
  dashboard: (projectId: string | undefined) => ['issues-dashboard', projectId] as const,
  reminders: (projectId: string | undefined) => ['issue-reminders', projectId] as const,
  detail: (projectId: string | undefined, issueId: string) => ['issue', projectId, issueId] as const,
  activities: (projectId: string | undefined, issueId: string) => ['issue-activities', projectId, issueId] as const,
  evidence: (projectId: string | undefined, issueId: string) => ['issue-evidence', projectId, issueId] as const,
  scheduledReminders: (projectId: string | undefined, issueId: string) => ['issue-scheduled-reminders', projectId, issueId] as const,
};

/** After an issue is created, changed or deleted: the project's lists, counts and dashboard. */
export function invalidateProjectIssues(queryClient: QueryClient, projectId: string | undefined): void {
  void queryClient.invalidateQueries({ queryKey: issueKeys.lists(projectId) });
  void queryClient.invalidateQueries({ queryKey: issueKeys.summary(projectId) });
  void queryClient.invalidateQueries({ queryKey: issueKeys.dashboard(projectId) });
}

/** After one issue changes: everything for the project, plus that issue's own detail, history and evidence. */
export function invalidateIssue(queryClient: QueryClient, projectId: string, issueId: string): void {
  invalidateProjectIssues(queryClient, projectId);
  void queryClient.invalidateQueries({ queryKey: issueKeys.detail(projectId, issueId) });
  void queryClient.invalidateQueries({ queryKey: issueKeys.activities(projectId, issueId) });
  void queryClient.invalidateQueries({ queryKey: issueKeys.evidence(projectId, issueId) });
}
