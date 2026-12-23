import { describe, it, expect } from 'vitest';
import { sectionsByDay, type NotificationListItem } from './notification-groups';

const single = (id: string, createdAt: string): NotificationListItem => ({
  kind: 'single',
  notification: { id, title: id, createdAt, priority: 'normal' } as never,
});

describe('sectionsByDay', () => {
  it('puts rows under Today, Yesterday and Earlier and drops empty sections', () => {
    const now = new Date(2026, 11, 23, 15, 0);
    const out = sectionsByDay([
      single('a', new Date(2026, 11, 23, 9, 0).toISOString()),
      single('b', new Date(2026, 11, 22, 23, 0).toISOString()),
      single('c', new Date(2026, 11, 10, 8, 0).toISOString()),
    ], now);
    expect(out.map((s) => [s.title, s.items.length])).toEqual([['Today', 1], ['Yesterday', 1], ['Earlier', 1]]);
    expect(sectionsByDay([single('a', new Date(2026, 11, 23, 9, 0).toISOString())], now).map((s) => s.title)).toEqual(['Today']);
  });
});
