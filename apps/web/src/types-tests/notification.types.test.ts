import { describe, it, expect } from 'vitest';
import { notificationRoute } from '../../../../packages/types/src/notification.types';

describe('notificationRoute', () => {
  it.each([
    ['issue', '/projects/p1/issues?issueId=r1'],
    ['rfi', '/projects/p1/rfis/r1'],
    ['snag_item', '/projects/p1/snagging?snagId=r1'],
    ['qaqc_record', '/projects/p1/qaqc'],
    ['submittal', '/projects/p1/submittals'],
    ['site_drawing', '/projects/p1/site-drawings?drawing=r1'],
    ['site_drawing_import_batch', '/projects/p1/site-drawings'],
    ['site_drawing_sync', '/projects/p1/site-drawings'],
    ['user_task', '/projects/my-tasks?task=r1'],
    ['request', '/projects/requests?id=r1'],
    ['meeting', '/meetings/r1'],
  ])('%s opens %s', (type, route) => {
    expect(notificationRoute(type, 'p1', 'r1')).toBe(route);
  });

  it('unknown resource types open nothing', () => {
    expect(notificationRoute('invoice', 'p1', 'r1')).toBeNull();
  });

  it('project records need a project; personal tasks and company requests do not', () => {
    for (const t of ['issue', 'rfi', 'site_drawing', 'meeting']) expect(notificationRoute(t, '', 'r1')).toBeNull();
    expect(notificationRoute('user_task', '', 't9')).toBe('/projects/my-tasks?task=t9');
    expect(notificationRoute('request', '', 'q9')).toBe('/projects/requests?id=q9');
  });
});
