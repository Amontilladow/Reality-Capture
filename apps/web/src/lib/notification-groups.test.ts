import { describe, expect, it } from 'vitest';
import { groupNotifications } from './notification-groups';
import type { Notification } from './api/notifications.api';

const n = (id: string, groupKey: string | null, readAt?: string): Notification => ({
  id, type: 'site_drawing_status_changed', title: 'Tower: x', createdAt: '2026-12-05T00:00:00Z', priority: 'normal', actionRequired: false, groupKey, readAt, projectId: 'p1',
});

describe('groupNotifications', () => {
  it('collapses rows of one bulk operation into a single group, keeping position and every row', () => {
    const out = groupNotifications([n('a', null), n('b', 'g1'), n('c', 'g1', 'x'), n('d', 'g1'), n('e', null)]);
    expect(out.map((o) => o.kind)).toEqual(['single', 'group', 'single']);
    const g = out[1] as Extract<(typeof out)[number], { kind: 'group' }>;
    expect(g.items.map((i) => i.id)).toEqual(['b', 'c', 'd']);
    expect(g.unread).toBe(2);
  });
  it('shows a group of one as a plain notification', () => {
    expect(groupNotifications([n('a', 'solo')]).map((o) => o.kind)).toEqual(['single']);
  });
  it('keeps different bulk operations apart', () => {
    expect(groupNotifications([n('a', 'g1'), n('b', 'g2'), n('c', 'g1'), n('d', 'g2')]).map((o) => o.kind)).toEqual(['group', 'group']);
  });
});
