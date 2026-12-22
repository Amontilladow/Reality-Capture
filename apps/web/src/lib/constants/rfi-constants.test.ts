import { describe, expect, it } from 'vitest';
import { getRfiDeadlineTimer, isRfiOverdue } from './rfi-constants';

const pastDue = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

describe('getRfiDeadlineTimer', () => {
  it('shows an answered RFI as answered, never overdue', () => {
    expect(getRfiDeadlineTimer(pastDue, 'answered')).toEqual({ state: 'closed', label: 'Answered' });
    expect(getRfiDeadlineTimer(pastDue, 'responded')).toEqual({ state: 'closed', label: 'Answered' });
  });

  it('shows a closed, cancelled, rejected or void RFI as closed', () => {
    for (const status of ['closed', 'cancelled', 'rejected', 'void'] as const) {
      expect(getRfiDeadlineTimer(pastDue, status)).toEqual({ state: 'closed', label: 'Closed' });
    }
  });

  it('counts down for an RFI that is still open, matching isRfiOverdue', () => {
    for (const status of ['open', 'submitted', 'under_review', 'awaiting_clarification'] as const) {
      expect(getRfiDeadlineTimer(pastDue, status).state).toBe('overdue');
      expect(isRfiOverdue(pastDue, status)).toBe(true);
    }
    expect(getRfiDeadlineTimer(undefined, 'open').label).toBe('No deadline');
  });
});
