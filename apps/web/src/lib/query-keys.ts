// React Query keys shared by more than one screen, in one place so a change
// made on one screen refreshes every other screen that shows the same data.
// A key is a prefix of its narrower variants: invalidating
// projectKeys.members(id) also refreshes projectKeys.assignableMembers(id).
// Pages read projectId from the route, so the keys accept it unresolved.

export { issueKeys } from './issue-queries';

type Id = string | null | undefined;

export const projectKeys = {
  list: () => ['projects'] as const,
  picker: () => ['projects', 'picker'] as const,
  detail: (projectId: Id) => ['project', projectId] as const,
  moduleAccess: (projectId: Id) => ['project-module-access', projectId] as const,
  myAccess: (projectId: Id) => ['project-my-access', projectId] as const,
  members: (projectId: Id) => ['members', projectId] as const,
  assignableMembers: (projectId: Id) => ['members', projectId, 'assignable'] as const,
  hierarchy: (projectId: Id) => ['hierarchy', projectId] as const,
  organizations: (projectId: Id) => ['project-organizations', projectId] as const,
  organizationMembers: (projectId: Id) => ['organizationMembers', projectId] as const,
  permissionGrants: (projectId: Id) => ['permissionGrants', projectId] as const,
  // A contractor list, optionally narrowed (a party type, or the screen that reads it) after the project id.
  contractors: (projectId: Id, ...rest: unknown[]) => ['project-contractors', projectId, ...rest] as const,
  // Every project, for one settings screen's picker ('all', 'all-for-mail-intake', ...); list() covers them.
  listFor: (purpose: string) => ['projects', purpose] as const,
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

// BIM viewer reads. The no-argument keys are prefixes that cover every project and model.
export const bimKeys = {
  viewerData: (projectId: Id, modelId: string | null | undefined) => ['bim-viewer-data', projectId, modelId] as const,
  elementsByGuid: () => ['bim-element-by-guid'] as const,
  elementByGuid: (projectId: Id, modelId: string | null | undefined, guid: string | null | undefined) => ['bim-element-by-guid', projectId, modelId, guid] as const,
  statusMaps: () => ['bim-element-status-map'] as const,
  statusMap: (projectId: Id, modelId: string | null | undefined) => ['bim-element-status-map', projectId, modelId] as const,
  levelProgress: (projectId: Id) => ['bim-level-progress', projectId] as const,
};

// Reality capture alignment to a model: alignments(projectId) covers every model's.
export const realityKeys = {
  alignments: (projectId: Id) => ['reality-alignment', projectId] as const,
  alignment: (projectId: Id, modelId: string | null | undefined) => ['reality-alignment', projectId, modelId] as const,
};

// The 360 viewer and BuildLens timeline: all(projectId) covers every location's.
export const viewerKeys = {
  all: (projectId: Id) => ['viewer', projectId] as const,
  location: (projectId: Id, locationId: string | null | undefined) => ['viewer', projectId, locationId] as const,
  capture: (projectId: Id, captureId: string | null | undefined) => ['capture', projectId, captureId] as const,
};

export const captureLocationKeys = {
  buildLens: (projectId: Id) => ['buildlens', 'locations', projectId] as const,
  cameras: (projectId: Id) => ['camera-locations', projectId] as const,
};

// Floor-plan drawings (camera maps and pins), not the Site Drawing Hub register below.
export const drawingKeys = {
  list: (projectId: Id) => ['drawings', projectId] as const,
  detail: (projectId: Id, drawingId: string | null | undefined) => ['drawing', projectId, drawingId] as const,
};

// Floor-plan pins: all(projectId) covers every drawing's pins.
export const pinKeys = {
  all: (projectId: Id) => ['pins', projectId] as const,
  forDrawing: (projectId: Id, drawingId: string | null | undefined) => ['pins', projectId, drawingId] as const,
};

// RFI lists add their filters after the project id; invalidating all(projectId) covers them all.
export const rfiKeys = {
  all: (projectId: Id) => ['rfis', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['rfis', projectId, ...filters] as const,
  summary: (projectId: Id, ...filters: unknown[]) => ['rfi-summary', projectId, ...filters] as const,
};

// Record lists add their filters after the project id; invalidating all(projectId) covers them all.
export const snagKeys = {
  all: (projectId: Id) => ['snag-items', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['snag-items', projectId, ...filters] as const,
  summary: (projectId: Id) => ['snag-summary', projectId] as const,
  detail: (projectId: Id, snagId: string | null | undefined) => ['snag', projectId, snagId] as const,
};

export const submittalKeys = {
  all: (projectId: Id) => ['submittals', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['submittals', projectId, ...filters] as const,
  summary: (projectId: Id) => ['submittal-summary', projectId] as const,
};

export const transmittalKeys = {
  all: (projectId: Id) => ['transmittals', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['transmittals', projectId, ...filters] as const,
  summary: (projectId: Id) => ['transmittal-summary', projectId] as const,
};

export const qaInspectionKeys = {
  all: (projectId: Id) => ['qa-inspections', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['qa-inspections', projectId, ...filters] as const,
  summary: (projectId: Id) => ['qa-summary', projectId] as const,
};

// NCR/SOR/WIR/MIR records.
export const qaqcKeys = {
  all: (projectId: Id) => ['qaqc-records', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['qaqc-records', projectId, ...filters] as const,
  summary: (projectId: Id) => ['qaqc-summary', projectId] as const,
};

export const documentKeys = {
  all: (projectId: Id) => ['documents', projectId] as const,
  list: (projectId: Id, ...filters: unknown[]) => ['documents', projectId, ...filters] as const,
};

// Risk intelligence and the Reports KPIs, read by the overview briefing, the Risk page and Reports.
export const riskKeys = {
  summary: (projectId: Id) => ['risk-summary', projectId] as const,
  top: (projectId: Id) => ['risk-top', projectId] as const,
  trend: (projectId: Id, days: number) => ['risk-trend', projectId, days] as const,
};

export const reportKeys = {
  kpis: (projectId: Id) => ['report-kpis', projectId] as const,
};

export const meetingKeys = {
  list: (projectId: Id) => ['meetings', projectId] as const,
};

export const auditKeys = {
  rfiDetail: (projectId: Id) => ['audit-project', projectId, 'rfi-detail'] as const,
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
  everything: (team: string) => ['requests', 'everything', team] as const,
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
  permissions: (projectId: Id) => ['site-drawing-permissions', projectId] as const,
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

// Mail Centre accounts, Outlook/Gmail sending integrations and a project's sent-mail history.
export const mailKeys = {
  status: () => ['mail-status'] as const,
  accounts: () => ['mail-accounts'] as const,
};

export const emailKeys = {
  integrationStatus: (provider: string) => ['email-integration', provider, 'status'] as const,
  messages: (projectId: Id, ...rest: unknown[]) => ['email-messages', projectId, ...rest] as const,
};

// Header badges and their pages.
export const messageKeys = {
  unreadCount: () => ['messages-unread-count'] as const,
  inboxPreview: () => ['messages-inbox-preview'] as const,
};

export const chatKeys = {
  unreadCount: () => ['chat-unread-count'] as const,
};

export const commandCenterKeys = {
  all: () => ['command-center'] as const,
  project: (projectId: Id) => ['command-center', projectId] as const,
};

export const toolKeys = {
  convertFormats: () => ['tools', 'convert', 'formats'] as const,
  convertTargets: (sourceId: string | null | undefined) => ['tools', 'convert', 'targets', sourceId] as const,
  pdfStatus: () => ['tools', 'pdf', 'status'] as const,
};

export const userKeys = {
  all: () => ['users', 'all'] as const,
};

// The caller's own workspace (tasks, agenda, saved items, calendars). all() covers every key below.
export const meKeys = {
  all: () => ['me'] as const,
  tasks: () => ['me', 'tasks'] as const,
  taskUpdates: (taskId: string) => ['me', 'tasks', taskId, 'updates'] as const,
  projectTasks: (projectId: string | null) => ['me', 'project-tasks', projectId] as const,
  agenda: (...rest: unknown[]) => ['me', 'agenda', ...rest] as const,
  priorities: (projectId: string | null) => ['me', 'priorities', projectId] as const,
  todayDeferrals: (...rest: unknown[]) => ['me', 'today-deferrals', ...rest] as const,
  workspace: (projectId: string | null) => ['me', 'workspace', projectId] as const,
  saved: () => ['me', 'saved'] as const,
  calendarConnections: () => ['me', 'calendar-connections'] as const,
  search: (query: string) => ['me', 'search', query] as const,
};

// Workforce (activity, scheduling, devices and its admin screens). Scopes are 'me' or 'company'.
export const workforceKeys = {
  team: () => ['workforce', 'team'] as const,
  activities: (userId: string, ...range: unknown[]) => ['workforce', 'activities', userId, ...range] as const,
  productivity: (userId: string, from: unknown, to: unknown) => ['workforce', 'productivity', userId, from, to] as const,
  screenshots: (userId: unknown, from: unknown, to: unknown) => ['workforce', 'screenshots', userId, from, to] as const,
  privacySettings: () => ['workforce', 'privacy-settings'] as const,
  devices: () => ['workforce', 'devices'] as const,
  applications: () => ['workforce', 'applications'] as const,
  reportingLines: () => ['workforce', 'reporting-lines'] as const,
  absences: (scope: 'me' | 'company') => ['workforce', 'absences', scope] as const,
  shifts: (scope: 'me' | 'company') => ['workforce', 'shifts', scope] as const,
  shiftPreferences: (scope: 'me') => ['workforce', 'shift-preferences', scope] as const,
  companySummary: (from: unknown, to: unknown) => ['workforce', 'reports', 'company-summary', from, to] as const,
  calendarIntegration: () => ['workforce', 'calendar-integration'] as const,
  calendarStatus: () => ['workforce', 'calendar-integration', 'status'] as const,
  calendarEventsToday: () => ['workforce', 'calendar-integration', 'events', 'today'] as const,
};
