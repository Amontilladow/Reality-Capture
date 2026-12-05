import type { UserTask } from '../../lib/workspace.api';

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function isOverdue(n: Pick<UserTask, 'dueDate' | 'dueTime' | 'status'>, today: string, now: string): boolean {
  if (n.status === 'done' || !n.dueDate) return false;
  if (n.dueDate !== today) return n.dueDate < today;
  return n.dueTime ? n.dueTime < now : false;
}

export function dueLabel(n: Pick<UserTask, 'dueDate' | 'dueTime'>, today: string): string | null {
  if (!n.dueDate) return null;
  let day: string;
  if (n.dueDate === today) day = 'Today';
  else if (n.dueDate === addDays(today, 1)) day = 'Tomorrow';
  else if (n.dueDate === addDays(today, -1)) day = 'Yesterday';
  else day = new Date(`${n.dueDate}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return n.dueTime ? `${day} ${n.dueTime}` : day;
}
