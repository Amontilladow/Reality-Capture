import type { Priority, RankedItem, UserTask } from './api/workspace.api';

// "My Day", "Important" and "Planned" are views over data that already exists: the caller's own tasks and
// reminders (user_tasks) and the project records assigned to them. Nothing new is stored. Pure functions so the
// rules are unit-tested rather than buried in the page.

export interface DayEntry {
  key: string;
  title: string;
  /** What it is, for the second line: "Task", "Reminder", "RFI" ... */
  label: string;
  projectName: string | null;
  priority: Priority | null;
  dueDate: string | null;
  dueTime: string | null;
  /** Own task or reminder (tick-off and edit in place) or a project record (opens in its own module). */
  task?: UserTask;
  item?: RankedItem;
}

const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function fromTask(t: UserTask): DayEntry {
  return {
    key: `task:${t.id}`, title: t.title, label: t.kind === 'reminder' ? 'Reminder' : 'Task', projectName: t.projectName,
    priority: t.priority, dueDate: t.dueDate, dueTime: t.dueTime, task: t,
  };
}

function fromItem(i: RankedItem, label: string): DayEntry {
  return {
    key: `${i.source}:${i.id}`, title: i.reference ? `${i.reference} · ${i.title}` : i.title, label, projectName: i.projectName,
    priority: i.priority, dueDate: i.dueDate, dueTime: i.dueTime, item: i,
  };
}

/** Overdue first, then by date and time, then by priority; undated items last. */
export function compareEntries(a: DayEntry, b: DayEntry): number {
  const da = a.dueDate ?? '9999-12-31';
  const db = b.dueDate ?? '9999-12-31';
  if (da !== db) return da < db ? -1 : 1;
  const ta = a.dueTime ?? '99:99';
  const tb = b.dueTime ?? '99:99';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return (a.priority ? PRIORITY_RANK[a.priority] : 4) - (b.priority ? PRIORITY_RANK[b.priority] : 4) || a.title.localeCompare(b.title);
}

const open = (t: UserTask) => t.status !== 'done';

/** What needs attention today: own items due today or overdue, anything pinned, and assigned records due today or overdue. */
export function buildMyDay(tasks: UserTask[], assigned: RankedItem[], today: string, label: (i: RankedItem) => string): DayEntry[] {
  const own = tasks.filter((t) => open(t) && (t.pinned || (t.dueDate !== null && t.dueDate <= today))).map(fromTask);
  const records = assigned.filter((i) => i.dueDate !== null && i.dueDate <= today).map((i) => fromItem(i, label(i)));
  return [...own, ...records].sort(compareEntries);
}

/** Own open tasks and reminders marked high or critical. */
export function buildImportant(tasks: UserTask[]): DayEntry[] {
  return tasks.filter((t) => open(t) && (t.priority === 'critical' || t.priority === 'high')).map(fromTask).sort(compareEntries);
}

export type PlannedGroupKey = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later';
export const PLANNED_GROUP_LABEL: Record<PlannedGroupKey, string> = {
  overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'Later this week', later: 'Later',
};
const PLANNED_ORDER: PlannedGroupKey[] = ['overdue', 'today', 'tomorrow', 'week', 'later'];

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Everything with a due date (own and assigned), grouped by how soon it is. Empty groups are dropped. */
export function buildPlanned(tasks: UserTask[], assigned: RankedItem[], today: string, label: (i: RankedItem) => string): { key: PlannedGroupKey; entries: DayEntry[] }[] {
  const all = [
    ...tasks.filter((t) => open(t) && t.dueDate).map(fromTask),
    ...assigned.filter((i) => i.dueDate).map((i) => fromItem(i, label(i))),
  ].sort(compareEntries);
  const groups = new Map<PlannedGroupKey, DayEntry[]>();
  for (const e of all) {
    const diff = daysBetween(today, e.dueDate as string);
    const key: PlannedGroupKey = diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff <= 7 ? 'week' : 'later';
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return PLANNED_ORDER.filter((k) => groups.has(k)).map((key) => ({ key, entries: groups.get(key) as DayEntry[] }));
}
