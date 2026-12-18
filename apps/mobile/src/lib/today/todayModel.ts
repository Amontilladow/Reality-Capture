// Turns the existing /me/agenda feed into the phone's Today list. Pure, so it can be unit tested.

export interface AgendaItem {
  key: string;
  source: string;
  id: string;
  title: string;
  reference: string | null;
  date: string; // YYYY-MM-DD in the person's time zone
  time: string | null; // HH:MM, null for all-day
  endTime?: string | null;
  location?: string | null;
  status: string;
  priority: 'critical' | 'high' | 'medium' | 'low' | null;
  done: boolean;
  mine: boolean;
  projectId: string | null;
  projectName: string | null;
  url?: string | null;
}

export interface TodaySection {
  key: 'overdue' | 'upNext' | 'anytime' | 'done';
  title: string;
  data: AgendaItem[];
}

const byTime = (a: AgendaItem, b: AgendaItem) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.title.localeCompare(b.title);
const byDateThenTime = (a: AgendaItem, b: AgendaItem) => a.date.localeCompare(b.date) || byTime(a, b);

/**
 * Overdue: my unfinished items dated before today. Up next: today's timed items, soonest first. Anytime: today's
 * untimed items. Done: finished today. Other people's project deadlines are not shown here; they belong to the
 * project, not to my day. Items I deferred on the web board are left out.
 */
export function buildToday(items: AgendaItem[], today: string, deferredKeys: ReadonlySet<string> = new Set()): TodaySection[] {
  const visible = items.filter((i) => (i.mine || i.source === 'event') && !deferredKeys.has(i.key));
  const overdue = visible.filter((i) => i.date < today && !i.done && i.source !== 'event').sort(byDateThenTime);
  const todays = visible.filter((i) => i.date === today);
  const upNext = todays.filter((i) => !i.done && i.time).sort(byTime);
  const anytime = todays.filter((i) => !i.done && !i.time).sort(byTime);
  const done = todays.filter((i) => i.done).sort(byTime);
  const sections: TodaySection[] = [
    { key: 'overdue', title: 'Overdue', data: overdue },
    { key: 'upNext', title: 'Up next', data: upNext },
    { key: 'anytime', title: 'Anytime today', data: anytime },
    { key: 'done', title: 'Done', data: done },
  ];
  return sections.filter((s) => s.data.length > 0);
}

/** "in 25 min", "now", "earlier"; only meaningful for a timed item on today's date. */
export function relativeTime(time: string | null, nowHHmm: string): string | null {
  if (!time) return null;
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const diff = toMin(time) - toMin(nowHHmm);
  if (diff <= -1 && diff > -60) return `${-diff} min ago`;
  if (diff <= -60) return 'earlier';
  if (diff === 0) return 'now';
  if (diff < 60) return `in ${diff} min`;
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  return m === 0 ? `in ${h} h` : `in ${h} h ${m} min`;
}

export const SOURCE_LABEL: Record<string, string> = {
  issue: 'Issue', rfi: 'RFI', snag: 'Snag', qaqc: 'QA/QC', submittal: 'Submittal', inspection: 'Inspection',
  task: 'Task', reminder: 'Reminder', event: 'Meeting',
};

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const localDate = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const localTime = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
