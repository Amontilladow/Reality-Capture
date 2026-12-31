import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { AttentionCenter, type AttentionFilter } from './AttentionCenter';
import * as api from '../../lib/api/workspace.api';
import type { AttentionItem, CommandCenterSummary, RankedItem } from '../../lib/api/workspace.api';

vi.mock('../../lib/api/workspace.api', () => ({ getPriorities: vi.fn() }));

function item(over: Partial<AttentionItem>): AttentionItem {
  return {
    key: over.id ?? 'k', type: 'rfi', id: 'r1', reference: 'RFI-001', title: 'Slab opening', responsible: 'Aws',
    dueDate: null, since: null, priority: null, status: 'AWAITING_REPLY', class: 'pending', label: 'Awaiting reply', ...over,
  };
}

const TODAY = '2026-12-20';
function data(items: AttentionItem[]): CommandCenterSummary {
  const counts = { critical: 0, overdue: 0, due_soon: 0, pending: 0, info: 0 };
  items.forEach((i) => { counts[i.class] += 1; });
  const overdueItems = items.filter((i) => i.dueDate && i.dueDate < TODAY).length;
  return { today: TODAY, kpis: { overdueItems }, attention: { counts, total: items.length, items } } as unknown as CommandCenterSummary;
}
const mineItem = (over: Partial<RankedItem>): RankedItem => ({
  source: 'qaqc', id: 'm', projectId: 'p1', projectName: null, reference: 'NCR-001', title: 'Compaction', status: 'open', priority: 'high',
  dueDate: null, dueTime: null, relation: 'assigned', recordType: 'ncr', score: 1, dueState: 'none', daysOverdue: 0, reason: '', nextAction: '', ...over,
});
const setMine = (items: RankedItem[], total = items.length) =>
  vi.mocked(api.getPriorities).mockResolvedValue({ today: TODAY, total, items, counts: { overdue: 0, dueToday: 0 } } as never);

function Harness(p: { items?: AttentionItem[]; start: AttentionFilter; isError: boolean }) {
  const [filter, setFilter] = useState(p.start);
  return <AttentionCenter projectId="p1" data={p.items && data(p.items)} isLoading={false} isError={p.isError} filter={filter} onFilter={setFilter} hour12={false} />;
}
function renderIt({ items, start = 'all', isError = false }: { items?: AttentionItem[]; start?: AttentionFilter; isError?: boolean }) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Harness items={items} start={start} isError={isError} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AttentionCenter', () => {
  beforeEach(() => setMine([]));

  it('says so when nothing needs attention, and when the list fails', () => {
    renderIt({ items: [] });
    expect(screen.getByText('Nothing on this project needs attention right now.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All 0' })).toHaveAttribute('aria-pressed', 'true');
    renderIt({ isError: true });
    expect(screen.getByText(/Couldn't load this list/)).toBeInTheDocument();
  });

  it('shows each record once with its link, responsible person and due date', () => {
    renderIt({
      items: [
        item({ id: 'c', type: 'snag', dueDate: '2026-12-20', class: 'critical', title: 'Leak' }),
        item({ id: 'a', class: 'overdue', dueDate: '2026-12-17' }),
        item({ id: 'b', type: 'qaqc', recordType: 'ncr', reference: null, title: 'Weld NCR', responsible: null, dueDate: '2026-12-21', class: 'due_soon' }),
      ],
    });
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Critical')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Today')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('link', { name: 'Slab opening' })).toHaveAttribute('href', '/projects/p1/rfis/a');
    expect(within(rows[1]).getByText('3d overdue')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Aws')).toBeInTheDocument();
    expect(within(rows[2]).getByRole('link', { name: 'Weld NCR' })).toHaveAttribute('href', '/projects/p1/qaqc/ncr/b');
    expect(within(rows[2]).getByText('QA/QC')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Unassigned')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Tomorrow')).toBeInTheDocument();
  });

  it('counts a critical item past its date as overdue too, like the figure above it', async () => {
    renderIt({ items: [item({ id: 'a', key: 'a', class: 'critical', dueDate: '2026-12-18', title: 'Crane' }), item({ id: 'b', key: 'b', title: 'Undated' })] });
    await userEvent.click(screen.getByRole('button', { name: 'Overdue 1' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Crane' })).toBeInTheDocument();
  });

  it("lists the caller's own work under Mine, private tasks included", async () => {
    setMine([
      mineItem({ id: 'q1', dueDate: '2026-12-19', dueState: 'overdue' }),
      mineItem({ id: 'r1', source: 'rfi', reference: 'RFI-7', title: 'Beam depth', relation: 'awaiting_response' }),
      mineItem({ id: 't1', source: 'task', reference: null, title: 'Call the lab', relation: 'own', dueDate: TODAY, dueTime: '15:00', dueState: 'today' }),
    ]);
    renderIt({ items: [] });
    await userEvent.click(await screen.findByRole('button', { name: 'Mine 3' }));
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByRole('link', { name: 'Compaction' })).toHaveAttribute('href', '/projects/p1/qaqc/ncr/q1');
    expect(within(rows[0]).getByText('1d overdue')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Waiting for your answer')).toBeInTheDocument();
    expect(within(rows[2]).getByRole('link', { name: 'Call the lab' })).toHaveAttribute('href', '/projects/my-tasks?task=t1');
    expect(within(rows[2]).getByText(/^Today, 15:00/)).toBeInTheDocument();
  });

  it('shows five, then all with a record type filter', async () => {
    const many = Array.from({ length: 8 }, (_, i) => item({ id: `r${i}`, key: `r${i}`, title: `RFI ${i}` }));
    renderIt({ items: [...many, item({ id: 'd', key: 'd', type: 'drawing', title: 'GA plan', label: 'Awaiting review' })] });
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by record type' }));
    await userEvent.click(screen.getByRole('option', { name: 'Drawing' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('Awaiting review')).toBeInTheDocument();
    expect(screen.queryByText('Unassigned')).toBeNull();
  });

  it('can still collapse the list after filtering it down to a few', async () => {
    const many = Array.from({ length: 6 }, (_, i) => item({ id: `r${i}`, key: `r${i}`, title: `RFI ${i}` }));
    renderIt({ items: [...many, item({ id: 'd', key: 'd', type: 'drawing', title: 'GA plan' })] });
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by record type' }));
    await userEvent.click(screen.getByRole('option', { name: 'Drawing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  it('opens a document under review on its category tab', () => {
    renderIt({ items: [item({ id: 'm1', key: 'm1', type: 'drawing', recordType: 'METHOD_STATEMENT', title: 'Chiller lifting', label: 'Method Statements: awaiting review' })] });
    expect(screen.getByText('Method Statements: awaiting review')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chiller lifting' })).toHaveAttribute('href', '/projects/p1/site-drawings?category=METHOD_STATEMENT&drawing=m1');
  });

  it('shows how long an undated item has waited', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    renderIt({ items: [item({ since: '2026-12-20T09:00:00Z' })] });
    expect(screen.getByText('3h waiting')).toBeInTheDocument();
    vi.useRealTimers();
  });
});
