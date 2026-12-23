// Shapes returned by the personal workspace (/me/...) and the project Command
// Center, shared so the API and the web app can't drift apart.
import type { CalendarProvider } from './workforce.types';
import type { PriorityLevel } from './issue.types';

export type WorkSource = 'task' | 'reminder' | 'issue' | 'rfi' | 'snag' | 'qaqc' | 'submittal' | 'inspection';

/** One thing on the user's plate, before it is ranked. */
export interface WorkItem {
  source: WorkSource;
  id: string;
  projectId: string | null;
  projectName: string | null;
  reference: string | null;
  title: string;
  status: string;
  priority: PriorityLevel | null;
  /** Due date in the user's own timezone, YYYY-MM-DD. */
  dueDate: string | null;
  /** Wall-clock due time in the user's timezone, HH:MM, when the record has one. */
  dueTime: string | null;
  /** Why this item is the user's: assigned to them, their own task, or waiting on them. */
  relation: 'assigned' | 'own' | 'awaiting_review' | 'awaiting_response';
  /** For QA/QC records: the record type used in the link (ncr, sor, wir, mir). */
  recordType?: string | null;
}

export interface RankedItem extends WorkItem {
  score: number;
  dueState: 'overdue' | 'today' | 'tomorrow' | 'this_week' | 'later' | 'none';
  daysOverdue: number;
  reason: string;
  nextAction: string;
}

export type AgendaCategory = 'my_tasks' | 'project_deadlines' | 'inspections' | 'reminders' | 'meetings';

export interface AgendaItem {
  key: string;
  source: WorkSource | 'event';
  id: string;
  category: AgendaCategory;
  /** Connected-calendar events only: which calendar, and a link to the event there. */
  provider?: CalendarProvider;
  url?: string | null;
  endTime?: string | null;
  location?: string | null;
  title: string;
  reference: string | null;
  date: string;
  time: string | null;
  status: string;
  priority: PriorityLevel | null;
  done: boolean;
  mine: boolean;
  projectId: string | null;
  projectName: string | null;
  recordType?: string | null;
}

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

/** Saved workspace settings; the API adds defaultPerspective (from the role) when it returns them. */
export interface WorkspacePreferences {
  timezone: string | null;
  clockFormat: '12h' | '24h' | 'auto';
  perspective: 'management' | 'engineer' | 'auto';
}

export const REPEAT_RULES = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type RepeatRule = (typeof REPEAT_RULES)[number];

export interface TaskStep { text: string; done: boolean }
