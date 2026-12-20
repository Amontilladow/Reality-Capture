import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// User test 19 Dec 2026: an issue's Email history said "No email sent yet"
// while M4OS had emailed escalations about it.
const automatic = vi.fn();
vi.mock('../../lib/api/email-integration.api', () => ({
  listEmailMessages: async () => ({ data: [] }),
  listAutomaticEmails: (...a: unknown[]) => automatic(...a),
}));
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'error' }));

import { EmailHistoryList } from './EmailHistoryList';

function renderList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EmailHistoryList projectId="p1" relatedRecordType="issue" relatedRecordId="i1" />
    </QueryClientProvider>,
  );
}

describe('EmailHistoryList', () => {
  it('lists the automatic emails M4OS sent about the record', async () => {
    automatic.mockResolvedValue([{
      id: 'd1', toEmail: 'engineer@example.com', status: 'delivered', attempts: 1,
      lastAttemptedAt: '2026-12-19T09:45:00Z', createdAt: '2026-12-19T09:45:00Z',
      notificationType: 'issue_escalated', subject: 'Escalation: issue overdue',
    }]);
    renderList();
    expect(await screen.findByText('Escalation: issue overdue')).toBeTruthy();
    expect(screen.getByText(/Sent automatically by M4OS/)).toBeTruthy();
    expect(screen.queryByText('No email sent yet.')).toBeNull();
    expect(automatic).toHaveBeenCalledWith('p1', { relatedRecordType: 'issue', relatedRecordId: 'i1' });
  });

  it('says no email was sent only when there is none of either kind', async () => {
    automatic.mockResolvedValue([]);
    renderList();
    expect(await screen.findByText('No email sent yet.')).toBeTruthy();
  });
});
