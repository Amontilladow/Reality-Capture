import type { CalendarProvider } from '@engineeringos/types';
import { apiGet, apiPost, apiPatch, apiDelete } from './client';

// The caller's own workspace (/me) and the project Command Center summary.
// The browser's time zone is sent along so a user who hasn't saved one in
// their preferences still gets "today" in their own zone.

export type Priority = 'critical' | 'high' | 'medium' | 'low';
export type WorkSource = 'task' | 'reminder' | 'issue' | 'rfi' | 'snag' | 'qaqc' | 'submittal' | 'inspection';
export type RecordType = 'issue' | 'rfi' | 'snag' | 'qaqc' | 'submittal' | 'inspection' | 'drawing' | 'task';

export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export interface WorkspacePreferences {
  timezone: string | null;
  clockFormat: '12h' | '24h' | 'auto';
  perspective: 'management' | 'engineer' | 'auto';
  defaultPerspective: 'management' | 'engineer';
}
export const getPreferences = () => apiGet<WorkspacePreferences>('/me/preferences');
export const updatePreferences = (body: Partial<Pick<WorkspacePreferences, 'timezone' | 'clockFormat' | 'perspective'>>) =>
  apiPatch<WorkspacePreferences>('/me/preferences', body);

export interface UserTask {
  id: string;
  kind: 'task' | 'reminder';
  title: string;
  description: string | null;
  notes: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: Priority;
  status: 'todo' | 'in_progress' | 'done';
  completedAt: string | null;
  projectId: string | null;
  projectName: string | null;
  linkedType: RecordType | null;
  linkedId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Sticky-note look and reminder (migration 112). */
  color: NoteColor | null;
  pinned: boolean;
  remindMinutes: number | null;
  /** Migration 117. */
  repeatRule: RepeatRule | null;
  steps: TaskStep[];
  sourceUrl: string | null;
  /** Migration 124: delegation. One record: the assignee does it, the person who assigned it sees the same task. */
  mine: boolean;
  assigneeId: string;
  assigneeName: string | null;
  assignedById: string | null;
  assignedByName: string | null;
}
export type RepeatRule = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export interface TaskStep { text: string; done: boolean }
export type NoteColor = 'yellow' | 'green' | 'pink' | 'blue' | 'purple' | 'orange';
export type UserTaskInput = Partial<Pick<UserTask, 'kind' | 'title' | 'description' | 'notes' | 'dueDate' | 'dueTime' | 'priority' | 'status' | 'projectId' | 'color' | 'pinned' | 'remindMinutes' | 'repeatRule' | 'steps' | 'sourceUrl'>> & {
  linkedType?: RecordType | null;
  linkedId?: string | null;
  /** Give the task to someone on the task's project. Omit to keep it yours. */
  assigneeId?: string;
};
export const listMyTasks = (q: { status?: string; kind?: string; projectId?: string } = {}) => apiGet<UserTask[]>('/me/tasks', { params: q });
export const createMyTask = (body: UserTaskInput & { title: string }) => apiPost<UserTask>('/me/tasks', body);
export const updateMyTask = (id: string, body: UserTaskInput) => apiPatch<UserTask>(`/me/tasks/${id}`, body);
export const deleteMyTask = (id: string) => apiDelete<{ id: string }>(`/me/tasks/${id}`);

export interface SavedItem {
  id: string;
  itemType: RecordType;
  itemId: string;
  label: string;
  note: string | null;
  projectId: string | null;
  projectName: string | null;
  recordType: string | null;
  createdAt: string;
  // True when the saved record has been deleted since it was saved.
  missing?: boolean;
}
export const listSaved = () => apiGet<SavedItem[]>('/me/saved');
export const saveItem = (itemType: RecordType, itemId: string, note?: string) => apiPost<SavedItem>('/me/saved', { itemType, itemId, note });
export const unsaveItem = (itemType: RecordType, itemId: string) => apiDelete(`/me/saved/${itemType}/${itemId}`);

export interface RankedItem {
  source: WorkSource;
  id: string;
  projectId: string | null;
  projectName: string | null;
  reference: string | null;
  title: string;
  status: string;
  priority: Priority | null;
  dueDate: string | null;
  dueTime: string | null;
  relation: 'assigned' | 'own' | 'awaiting_review' | 'awaiting_response';
  recordType?: string | null;
  score: number;
  dueState: 'overdue' | 'today' | 'tomorrow' | 'this_week' | 'later' | 'none';
  daysOverdue: number;
  reason: string;
  nextAction: string;
}
export interface PrioritiesResponse {
  timezone: string;
  today: string;
  generatedAt: string;
  total: number;
  counts: { overdue: number; dueToday: number };
  items: RankedItem[];
}
export const getPriorities = (projectId?: string, limit = 7) =>
  apiGet<PrioritiesResponse>('/me/priorities', { params: { projectId, limit, tz: browserTimeZone() } });

export interface WorkspaceResponse {
  timezone: string;
  today: string;
  assigned: RankedItem[];
  awaitingReview: RankedItem[];
  awaitingResponse: RankedItem[];
  dueToday: RankedItem[];
  overdue: RankedItem[];
  ownTasks: RankedItem[];
  recentlyAssigned: { source: 'issue'; id: string; projectId: string; reference: string | null; title: string; at: string }[];
}
export const getWorkspace = (projectId?: string) =>
  apiGet<WorkspaceResponse>('/me/workspace', { params: { projectId, tz: browserTimeZone() } });

export type AgendaCategory = 'my_tasks' | 'project_deadlines' | 'inspections' | 'reminders' | 'meetings';
export type { CalendarProvider };
export interface AgendaItem {
  key: string;
  source: WorkSource | 'event';
  /** Events from a connected Google/Outlook calendar (read-only). */
  provider?: CalendarProvider;
  url?: string | null;
  endTime?: string | null;
  location?: string | null;
  id: string;
  category: AgendaCategory;
  title: string;
  reference: string | null;
  date: string;
  time: string | null;
  status: string;
  priority: Priority | null;
  done: boolean;
  mine: boolean;
  projectId: string | null;
  projectName: string | null;
  recordType?: string | null;
}
export interface AgendaResponse {
  timezone: string; from: string; to: string; meetingsAvailable: boolean;
  /** Connected calendars read for this range, and whether each read worked. */
  calendars?: { provider: CalendarProvider; ok: boolean }[];
  items: AgendaItem[];
}

export interface CalendarConnection {
  provider: CalendarProvider;
  configured: boolean;
  connected: boolean;
  connectedAt: string | null;
  lastUsedAt: string | null;
}
const SLUG: Record<CalendarProvider, string> = { google_calendar: 'google', outlook_calendar: 'outlook', caldav: 'caldav' };
export const CALENDAR_PROVIDER_LABEL: Record<CalendarProvider, string> = { google_calendar: 'Google Calendar', outlook_calendar: 'Outlook Calendar', caldav: 'CalDAV (self-hosted)' };
export const listCalendarConnections = () => apiGet<CalendarConnection[]>('/me/calendar-connections');
export const getCalendarAuthorizeUrl = (p: CalendarProvider) => apiGet<{ url: string }>(`/me/calendar-connections/${SLUG[p]}/authorize-url`);
export const connectCaldav = (body: { calendarUrl: string; username: string; password: string }) =>
  apiPost<{ connected: boolean }>('/me/calendar-connections/caldav', body);
export const disconnectCalendar = (p: CalendarProvider) => apiDelete(`/me/calendar-connections/${SLUG[p]}`);
export const getAgenda = (from: string, to: string, projectId?: string) =>
  apiGet<AgendaResponse>('/me/agenda', { params: { from, to, projectId, tz: browserTimeZone() } });

export interface SearchResult {
  type: 'project' | 'issue' | 'rfi' | 'snag' | 'qaqc' | 'drawing' | 'user' | 'task' | 'saved';
  id: string;
  projectId: string | null;
  projectName: string | null;
  reference: string | null;
  title: string;
  status: string | null;
  recordType: string | null;
}
export const searchEverything = (q: string) => apiGet<{ query: string; results: SearchResult[] }>('/me/search', { params: { q } });

export type AttentionClass = 'critical' | 'overdue' | 'due_soon' | 'pending' | 'info';
export interface AttentionItem {
  key: string;
  type: 'drawing' | 'rfi' | 'qaqc' | 'inspection' | 'submittal' | 'issue' | 'snag';
  id: string;
  reference: string | null;
  title: string;
  responsible: string | null;
  dueDate: string | null;
  since: string | null;
  priority: string | null;
  status: string;
  class: AttentionClass;
  label: string;
  recordType?: string | null;
}
export interface CommandCenterSummary {
  timezone: string;
  today: string;
  project: { id: string; name: string; code: string | null; status: string; location: string | null; lastUpdatedAt: string | null };
  kpis: {
    totalDrawings: number;
    drawingsUnderReview: number;
    pendingActions: number;
    overdueItems: number;
    documentCompliance: number | null;
    complianceBasis: { approved: number; known: number; minimum: number };
  };
  attention: { counts: Record<AttentionClass, number>; total: number; items: AttentionItem[] };
}
export const getCommandCenter = (projectId: string) =>
  apiGet<CommandCenterSummary>(`/projects/${projectId}/command-center`, { params: { tz: browserTimeZone() } });

// Today board: "can't make it" decisions. Never changes an external calendar;
// a personal task given a new date also has its due date moved (undo restores it).
export interface TodayDeferral {
  id: string; itemKey: string; source: string; itemId: string; localDate: string;
  reason: string | null; newDate: string | null; createdAt: string;
}
export const listTodayDeferrals = (date: string) => apiGet<TodayDeferral[]>('/me/today-deferrals', { params: { date } });
export const deferTodayItem = (body: { itemKey: string; source: string; itemId: string; date: string; reason?: string; newDate?: string }) =>
  apiPost<TodayDeferral>('/me/today-deferrals', body);
export const undoTodayDeferral = (id: string) => apiDelete<{ id: string }>(`/me/today-deferrals/${id}`);
