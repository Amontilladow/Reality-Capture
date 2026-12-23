import type { Notification } from './api/notifications.api';

/** One row in the notification list: a single notification, or the collapsed rows of one bulk operation. */
export type NotificationListItem =
  | { kind: 'single'; notification: Notification }
  | { kind: 'group'; groupKey: string; items: Notification[]; unread: number; latest: Notification; projectId?: string };

/**
 * Collapses the per-drawing rows that share a groupKey (one bulk update) into a single item, keeping the first
 * position of the group in the list. Every drawing's own row stays inside `items`, so its history is still reachable.
 * A group of one is shown as a plain notification.
 */
export function groupNotifications(list: Notification[]): NotificationListItem[] {
  const byKey = new Map<string, Notification[]>();
  for (const n of list) if (n.groupKey) byKey.set(n.groupKey, [...(byKey.get(n.groupKey) ?? []), n]);
  const out: NotificationListItem[] = [];
  const emitted = new Set<string>();
  for (const n of list) {
    const items = n.groupKey ? byKey.get(n.groupKey)! : null;
    if (!n.groupKey || !items || items.length < 2) { out.push({ kind: 'single', notification: n }); continue; }
    if (emitted.has(n.groupKey)) continue;
    emitted.add(n.groupKey);
    out.push({ kind: 'group', groupKey: n.groupKey, items, unread: items.filter((i) => !i.readAt).length, latest: items[0], projectId: n.projectId });
  }
  return out;
}

export function groupTitle(g: Extract<NotificationListItem, { kind: 'group' }>): string {
  const project = g.latest.title.split(':')[0];
  return `${project}: ${g.items.length} drawings updated`;
}

export type NotificationSection = { title: string; items: NotificationListItem[] };
export const itemDate = (it: NotificationListItem) => (it.kind === 'group' ? it.latest.createdAt : it.notification.createdAt);
export const itemUnread = (it: NotificationListItem) => (it.kind === 'group' ? it.unread > 0 : !it.notification.readAt);

/** Splits the feed (already newest first) into Today, Yesterday and Earlier, leaving out empty sections. */
export function sectionsByDay(items: NotificationListItem[], now = new Date()): NotificationSection[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const sections: NotificationSection[] = [
    { title: 'Today', items: [] }, { title: 'Yesterday', items: [] }, { title: 'Earlier', items: [] },
  ];
  for (const it of items) {
    const t = new Date(itemDate(it)).getTime();
    sections[t >= startOfToday ? 0 : t >= startOfYesterday ? 1 : 2].items.push(it);
  }
  return sections.filter((sec) => sec.items.length > 0);
}
