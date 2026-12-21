import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IssueDashboard } from './IssuesPage';
import type { IssueDashboard as IssueDashboardData } from '../../lib/api/issues.api';

const oneIssue: IssueDashboardData = {
  byStatus: { open: 1 },
  byPriority: { medium: 1 },
  people: [{
    userId: 'u1', name: 'Ibrahim Thittummal', raised: 1, open: 1, inProgress: 0, resolved: 0, closed: 0, overdue: 0, avgCloseDays: null,
  }],
};

function renderDashboard(dashboard: IssueDashboardData) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <IssueDashboard projectId="p1" dashboard={dashboard} isLoading={false} />
    </QueryClientProvider>,
  );
}

describe('Issues dashboard on phones', () => {
  it('shows each person as a card with every figure, next to the wide table kept for larger screens', () => {
    const { container } = renderDashboard(oneIssue);
    const cards = container.querySelector('.sm\\:hidden');
    expect(cards).not.toBeNull();
    const card = within(cards as HTMLElement);
    expect(card.getByText('Ibrahim Thittummal')).toBeTruthy();
    for (const label of ['Raised', 'Open', 'In progress', 'Resolved', 'Closed', 'Overdue']) {
      expect(card.getByText(label)).toBeTruthy();
    }
    expect(card.getByText(/Avg close time/)).toBeTruthy();
    // the nine-column table is hidden below the sm breakpoint, never squeezed into the phone width
    expect(container.querySelector('table')?.closest('.hidden.sm\\:block')).not.toBeNull();
  });

  it('stacks the status and priority panels on phones', () => {
    const { container } = renderDashboard(oneIssue);
    expect(screen.getByText('By status')).toBeTruthy();
    expect(container.querySelector('.grid-cols-1.sm\\:grid-cols-2')).not.toBeNull();
  });
});
