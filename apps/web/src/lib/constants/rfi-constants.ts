import { RFI_DONE_STATUSES, type RfiStatus, type RfiPriority, type RfiWorkflowStatus } from '@engineeringos/types';
import { getDeadlineTimer, type DeadlineTimer } from './issue-constants';
import { TONE_CLASS, RFI_LEGACY_STATUS_TONE, RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE } from '../status-tone';

export const RFI_STATUSES: RfiStatus[] = ['open', 'answered', 'closed', 'void'];
export const RFI_PRIORITIES: RfiPriority[] = ['critical', 'high', 'medium', 'low'];

// Legacy-only label/badge maps: kept exactly as they were (RfisPage's status
// filter dropdown and any other legacy-only consumer still key off these).
export const RFI_STATUS_LABELS: Record<RfiStatus, string> = {
  open: 'Open',
  answered: 'Answered',
  closed: 'Closed',
  void: 'Void',
};

export const RFI_STATUS_BADGE_CLASS: Record<RfiStatus, string> = Object.fromEntries(
  Object.entries(RFI_LEGACY_STATUS_TONE).map(([status, tone]) => [status, TONE_CLASS[tone]]),
) as Record<RfiStatus, string>;

// Full workflow vocabulary (Phase 3, additive): superset of the legacy maps
// above, used by RfiDetailPage, which renders both legacy RFIs (status
// 'open'/'answered') and RFIs that have moved through the new state machine
// ('draft'/'submitted'/'under_review'/'awaiting_clarification'/'responded'/
// 'rejected'/'cancelled') with one consistent badge lookup.
export { RFI_WORKFLOW_STATUS_LABELS } from '@engineeringos/types';

export const RFI_WORKFLOW_STATUS_BADGE_CLASS: Record<RfiWorkflowStatus, string> = Object.fromEntries(
  Object.entries(RFI_WORKFLOW_STATUS_TONE).map(([status, tone]) => [status, TONE_CLASS[tone]]),
) as Record<RfiWorkflowStatus, string>;

export { RFI_PRIORITY_LABELS } from '@engineeringos/types';

export const RFI_PRIORITY_BADGE_CLASS: Record<RfiPriority, string> = Object.fromEntries(
  Object.entries(RFI_PRIORITY_TONE).map(([priority, tone]) => [priority, TONE_CLASS[tone]]),
) as Record<RfiPriority, string>;

// Warning-colored badge for the Drawing impact column/field; same 'warn'
// token RfisPage's own Cost/Time impact badges already use, so all three
// impact fields read as one consistent visual family.
export const DRAWING_IMPACT_BADGE_CLASS = 'badge bg-warn/15 text-warn';

// Same "done" list as the API's RFI summary (RFI_DONE_STATUSES).
export function isRfiOverdue(dueDate: string | undefined, status: RfiWorkflowStatus): boolean {
  if (!dueDate) return false;
  if ((RFI_DONE_STATUSES as readonly RfiWorkflowStatus[]).includes(status)) return false;
  return new Date(dueDate).getTime() < Date.now();
}

// The Aging badge for an RFI. A done RFI (answered, closed, cancelled...) shows
// as finished, never as "Overdue", matching isRfiOverdue above.
export function getRfiDeadlineTimer(dueDate: string | undefined, status: RfiWorkflowStatus): DeadlineTimer {
  if ((RFI_DONE_STATUSES as readonly RfiWorkflowStatus[]).includes(status)) {
    return { state: 'closed', label: status === 'answered' || status === 'responded' ? 'Answered' : 'Closed' };
  }
  return getDeadlineTimer(dueDate, 'open');
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
