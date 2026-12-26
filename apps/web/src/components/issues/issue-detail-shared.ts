import type { getActivities } from '../../lib/api/issues.api';

// Small pieces the IssueDetail panels share.

/** One row of the issue's activity history, as getActivities returns it. */
export type IssueActivityRow = Awaited<ReturnType<typeof getActivities>>[number];

/** A project member's display name: first and last name, else their email. */
export const memberLabel = (m: { firstName?: string | null; lastName?: string | null; email?: string }) =>
  [m.firstName, m.lastName].filter(Boolean).join(' ') || m.email || 'Someone';
