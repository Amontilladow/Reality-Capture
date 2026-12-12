import { describe, expect, it } from 'vitest';
import { notificationRoute } from '@engineeringos/types';

describe('notificationRoute for drawings', () => {
  it('opens the specific drawing inside its project and never carries a file URL', () => {
    const r = notificationRoute('site_drawing', 'p1', 'd1')!;
    expect(r).toBe('/projects/p1/site-drawings?drawing=d1');
    expect(r).not.toMatch(/https?:|X-Amz|signed/i);
  });
  it('keeps batch and sync notifications on the register', () => {
    expect(notificationRoute('site_drawing_import_batch', 'p1', 'b1')).toBe('/projects/p1/site-drawings');
  });
});

describe('notificationRoute for personal tasks', () => {
  it('opens My tasks with the item highlighted, with or without a project', () => {
    expect(notificationRoute('user_task', '', 't1')).toBe('/projects/my-tasks?task=t1');
    expect(notificationRoute('request', '', 'r1')).toBe('/projects/requests?id=r1');
    expect(notificationRoute('user_task', 'p1', 't1')).toBe('/projects/my-tasks?task=t1');
  });
});
