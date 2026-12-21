// Which page a notification opens, by the record it is about. One map for
// every place a notification can be opened from: the bell, the
// Notifications page, and a phone/browser push notification (which the API
// builds the link for). Issues deep-link to the record itself; the other
// types land on their list page. null = no page to open.
export function notificationRoute(resourceType: string, projectId: string, resourceId: string): string | null {
  // Personal tasks and company-wide requests need no project; every other record page lives inside one.
  if (!projectId && resourceType !== 'user_task' && resourceType !== 'request') return null;
  switch (resourceType) {
    case 'issue': return `/projects/${projectId}/issues?issueId=${resourceId}`;
    case 'rfi': return `/projects/${projectId}/rfis/${resourceId}`;
    case 'snag_item': return `/projects/${projectId}/snagging?snagId=${resourceId}`;
    case 'qaqc_record': return `/projects/${projectId}/qaqc`;
    case 'submittal': return `/projects/${projectId}/submittals`;
    // A drawing change opens that drawing (the register's detail drawer, which shows its revision history);
    // access is still enforced by the API for the signed-in user. No storage URL is ever part of this link.
    case 'site_drawing': return `/projects/${projectId}/site-drawings?drawing=${resourceId}`;
    case 'site_drawing_import_batch':
    case 'site_drawing_sync':
      return `/projects/${projectId}/site-drawings`;
    // A task or reminder reminder opens My tasks with that item highlighted; a personal task need not belong to a project.
    case 'user_task': return `/projects/my-tasks?task=${resourceId}`;
    // A leave or IT request opens the Requests tab on that request (company-wide, no project needed).
    case 'request': return `/projects/requests?id=${resourceId}`;
    // A meeting invitation opens that meeting's page; the API still checks project access.
    case 'meeting': return `/meetings/${resourceId}`;
    default: return null;
  }
}
