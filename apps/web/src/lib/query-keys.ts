// React Query keys shared by more than one screen, in one place so a change
// made on one screen refreshes every other screen that shows the same data.
// A key is a prefix of its narrower variants: invalidating
// projectKeys.members(id) also refreshes projectKeys.assignableMembers(id).
// Pages read projectId from the route, so the keys accept it unresolved.

export { issueKeys } from './issue-queries';

type Id = string | undefined;

export const projectKeys = {
  list: () => ['projects'] as const,
  picker: () => ['projects', 'picker'] as const,
  detail: (projectId: Id) => ['project', projectId] as const,
  members: (projectId: Id) => ['members', projectId] as const,
  assignableMembers: (projectId: Id) => ['members', projectId, 'assignable'] as const,
  hierarchy: (projectId: Id) => ['hierarchy', projectId] as const,
  organizations: (projectId: Id) => ['project-organizations', projectId] as const,
  organizationMembers: (projectId: Id) => ['organizationMembers', projectId] as const,
};

export const notificationKeys = {
  unreadCount: () => ['notifications-unread-count'] as const,
  list: () => ['notifications-list'] as const,
  history: (...filters: unknown[]) => ['notifications-history', ...filters] as const,
};
