// Pure helper (no React Native imports): the Notification Center groups its rows under Today / Yesterday / date.
export interface DayGroup<T> { title: string; data: T[] }

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

// Input is already newest first (the API's order); groups keep that order.
export function groupByDay<T extends { createdAt: string }>(items: T[], now: Date = new Date()): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const title = dayLabel(item.createdAt, now);
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.data.push(item); else groups.push({ title, data: [item] });
  }
  return groups;
}
