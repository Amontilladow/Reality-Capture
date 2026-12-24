import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EngineeringReviewDashboard } from './EngineeringReviewDashboard';

const api = vi.hoisted(() => ({ getEdarDashboard: vi.fn() }));
vi.mock('../../../lib/api/edar.api', async (orig) => ({ ...(await orig<typeof import('../../../lib/api/edar.api')>()), ...api }));

describe('EngineeringReviewDashboard', () => {
  it('shows the review figures and filters the register when a figure is tapped', async () => {
    api.getEdarDashboard.mockResolvedValue({
      pendingReview: 40, underReview: 2, overdue: 3, openActions: 5, pendingVerification: 1, onHold: 0, released: 7, underRectification: 4, reviewRequired: 0, notSubmitted: 40,
      byDiscipline: [{ discipline: 'Electrical', openActions: 5 }],
      overdueItems: [{ drawingId: 'd9', drawingNumber: 'E-201', revisionNumber: '02', slaDueAt: '2026-12-23T08:00:00Z', reviewerName: null }],
      myActions: [],
    });
    const onFilter = vi.fn();
    const onOpen = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><EngineeringReviewDashboard projectId="p" onFilter={onFilter} onOpenDrawing={onOpen} /></QueryClientProvider>);
    expect(await screen.findByText('42')).toBeInTheDocument(); // pending + under review
    await userEvent.click(screen.getByRole('button', { name: /Overdue \(24 h\)/ }));
    expect(onFilter).toHaveBeenCalledWith('overdue');
    await userEvent.click(screen.getByRole('button', { name: /E-201 Rev 02/ }));
    expect(onOpen).toHaveBeenCalledWith('d9');
    expect(screen.getByText(/40 drawing\(s\) are waiting for review/)).toBeInTheDocument();
  });
});
