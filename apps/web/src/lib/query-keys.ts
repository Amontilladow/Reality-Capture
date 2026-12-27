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

// Captures (site photos and 360s). Every capture list of a project starts with
// all(projectId), so invalidating it after an upload, edit or delete refreshes them all.
export const captureKeys = {
  all: (projectId: Id) => ['captures', projectId] as const,
  forLocation: (projectId: Id, locationId: string | null | undefined, reality: boolean) => ['captures', projectId, locationId, reality] as const,
  pin: (projectId: Id, locationId: string | null | undefined) => ['captures', projectId, 'pin', locationId] as const,
  picker: (projectId: Id) => ['captures', projectId, 'picker'] as const,
  library: (projectId: Id, query: unknown) => ['captures', projectId, 'library', query] as const,
  unassignedCount: (projectId: Id) => ['captures', projectId, 'unassigned-count'] as const,
  station: (projectId: Id, stationId: string | null | undefined) => ['captures', projectId, 'station', stationId] as const,
  one: (projectId: Id, captureId: string | null | undefined) => ['captures', projectId, 'one', captureId] as const,
};

export const bimModelKeys = {
  list: (projectId: Id) => ['bim-models', projectId] as const,
};

// Floor-plan drawings (camera maps and pins), not the Site Drawing Hub register below.
export const drawingKeys = {
  list: (projectId: Id) => ['drawings', projectId] as const,
};

// RFI lists add their filters after the project id; invalidating all(projectId) covers them all.
export const rfiKeys = {
  all: (projectId: Id) => ['rfis', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['rfis', projectId, ...filters] as const,
};

// Requests (approval forms): not project-scoped. Invalidating all() refreshes every list below.
export const requestKeys = {
  all: () => ['requests'] as const,
  meta: () => ['requests', 'meta'] as const,
  users: () => ['requests', 'users'] as const,
  profile: (userId: string | null | undefined) => ['requests', 'profile', userId] as const,
  roles: () => ['requests', 'roles'] as const,
  directors: (projectId: Id) => ['requests', 'directors', projectId] as const,
  signature: () => ['requests', 'signature'] as const,
  detail: (requestId: string) => ['requests', 'detail', requestId] as const,
  pdf: (requestId: string, version: string) => ['requests', 'pdf', requestId, version] as const,
  mine: (team: string) => ['requests', 'mine', team] as const,
  inbox: (team: string) => ['requests', 'inbox', team] as const,
};

// Site drawings: the register, the hub, packages, imports and one drawing.
export const edarKeys = {
  dashboard: (projectId: Id) => ['edar-dashboard', projectId] as const,
  drawing: (projectId: Id, drawingId: string | null | undefined) => ['edar-drawing', projectId, drawingId] as const,
  settings: (projectId: Id) => ['edar-settings', projectId] as const,
  people: (projectId: Id) => ['edar-people', projectId] as const,
};

export const siteDrawingKeys = {
  list: (projectId: Id, ...rest: unknown[]) => ['site-drawings', projectId, ...rest] as const,
  detail: (projectId: Id, drawingId: string | null | undefined) => ['site-drawing', projectId, drawingId] as const,
  revisions: (projectId: Id, drawingId: string | null | undefined) => ['site-drawing-revisions', projectId, drawingId] as const,
  notifyMe: (projectId: Id, drawingId: string | null | undefined) => ['site-drawing-notify-me', projectId, drawingId] as const,
  dashboardStats: (projectId: Id, ...rest: unknown[]) => ['site-drawing-dashboard-stats', projectId, ...rest] as const,
  hubCounts: (projectId: Id) => ['site-drawing-hub-counts', projectId] as const,
  reviewQueue: (projectId: Id) => ['site-drawing-review-queue', projectId] as const,
  offlinePackages: (projectId: Id) => ['site-drawing-offline-packages', projectId] as const,
  packages: (projectId: Id, ...rest: unknown[]) => ['site-drawing-packages', projectId, ...rest] as const,
  packageDrawings: (projectId: Id, ...rest: unknown[]) => ['site-drawing-package-drawings', projectId, ...rest] as const,
  packageCategories: (projectId: Id) => ['site-drawing-package-categories', projectId] as const,
  importBatches: (projectId: Id) => ['site-drawing-import-batches', projectId] as const,
  orgMappings: (projectId: Id) => ['site-drawing-org-mappings', projectId] as const,
  filterOptions: (projectId: Id, ...rest: unknown[]) => ['site-drawing-filter-options', projectId, ...rest] as const,
  revisionConflicts: (projectId: Id) => ['site-drawing-revision-conflicts', projectId] as const,
  sourceHealth: (projectId: Id) => ['site-drawing-source-health', projectId] as const,
  numberExists: (projectId: Id, ...rest: unknown[]) => ['site-drawing-number-exists', projectId, ...rest] as const,
  bulkPreview: (projectId: Id, ...rest: unknown[]) => ['site-drawing-bulk-preview', projectId, ...rest] as const,
};

// The caller's Platform Owner status (navigation hints, the plan card, Reality Capture). One entry for the whole
// app: lib/hooks/use-platform-owner.ts reads it.
export const platformOwnerKeys = {
  status: () => ['platform-owner'] as const,
};

// Whether OpenInbox email intake is switched on (the API answers 404 while it is off).
export const mailIntakeKeys = {
  status: () => ['mail-intake-status'] as const,
};
