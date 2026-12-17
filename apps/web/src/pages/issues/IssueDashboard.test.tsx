import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IssueDashboard } from './IssuesPage';
import type { IssueListItem } from '../../lib/api/issues.api';

const issue = (over: Partial<IssueListItem>) => ({
  id: 'i1', status: 'open', priority: 'medium', createdBy: 'u1', createdByName: 'Ibrahim Thittummal',
  assignedTo: 'u1', assignedToName: 'Ibrahim Thittummal', deadline: null, closedAt: null, createdAt: '2026-12-01T00:00:00Z',
  ...over,
}) as unknown as IssueListItem;

function renderDashboard(issues: IssueListItem[]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <IssueDashboard projectId="p1" dashboardIssues={issues} isLoading={false} />
    </QueryClientProvider>,
  );
}

describe('Issues dashboard on phones', () => {
  it('shows each person as a card with every figure, next to the wide table kept for larger screens', () => {
    const { container } = renderDashboard([issue({})]);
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
    const { container } = renderDashboard([issue({})]);
    expect(screen.getByText('By status')).toBeTruthy();
    expect(container.querySelector('.grid-cols-1.sm\\:grid-cols-2')).not.toBeNull();
  });
});
