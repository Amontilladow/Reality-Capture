import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AttentionCenter, type AttentionFilter } from './AttentionCenter';
import type { AttentionItem, CommandCenterSummary } from '../../lib/api/workspace.api';

function item(over: Partial<AttentionItem>): AttentionItem {
  return {
    key: over.id ?? 'k', type: 'rfi', id: 'r1', reference: 'RFI-001', title: 'Slab opening', responsible: 'Aws',
    dueDate: null, since: null, priority: null, status: 'AWAITING_REPLY', class: 'pending', label: 'Awaiting reply', ...over,
  };
}

function data(items: AttentionItem[]): CommandCenterSummary {
  const counts = { critical: 0, overdue: 0, due_soon: 0, pending: 0, info: 0 };
  items.forEach((i) => { counts[i.class] += 1; });
  return { today: '2026-12-20', attention: { counts, total: items.length, items } } as unknown as CommandCenterSummary;
}

function renderIt(props: { items?: AttentionItem[]; filter?: AttentionFilter; isLoading?: boolean; isError?: boolean; onFilter?: (f: AttentionFilter) => void }) {
  const onFilter = props.onFilter ?? vi.fn();
  render(
    <MemoryRouter>
      <AttentionCenter projectId="p1" data={props.items ? data(props.items) : undefined} isLoading={!!props.isLoading} isError={!!props.isError}
        filter={props.filter ?? 'all'} onFilter={onFilter} />
    </MemoryRouter>,
  );
  return onFilter;
}

describe('AttentionCenter', () => {
  it('shows the empty message when nothing needs attention', () => {
    renderIt({ items: [] });
    expect(screen.getByText('Nothing on this project needs attention right now.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All · 0' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows an error message', () => {
    renderIt({ isError: true });
    expect(screen.getByText("Couldn't load what needs attention.")).toBeInTheDocument();
  });

  it('renders rows with links, responsible, due text and readable status', () => {
    renderIt({
      items: [
        item({ id: 'a', class: 'overdue', dueDate: '2026-12-17', status: 'UNDER_REVIEW' }),
        item({ id: 'b', type: 'qaqc', recordType: 'ncr', reference: null, title: 'Weld NCR', responsible: null, dueDate: '2026-12-21', class: 'due_soon' }),
        item({ id: 'c', type: 'snag', dueDate: '2026-12-20', class: 'critical', title: 'Leak' }),
      ],
    });
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByRole('link', { name: 'Slab opening' })).toHaveAttribute('href', '/projects/p1/rfis/a');
    expect(within(rows[0]).getByText('3d overdue')).toBeInTheDocument();
    expect(within(rows[0]).getByText('under review')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('link', { name: 'Weld NCR' })).toHaveAttribute('href', '/projects/p1/qaqc/ncr/b');
    expect(within(rows[1]).getByText('Tomorrow')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Unassigned')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Today')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overdue · 1' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Due soon · 1' })).toBeInTheDocument();
  });

  it('filters by class from props and reports tab clicks', async () => {
    const onFilter = renderIt({ items: [item({ id: 'a', class: 'overdue' }), item({ id: 'b', class: 'info', title: 'FYI' })], filter: 'critical' });
    expect(screen.getByText('Nothing matches this filter.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'For information · 1' }));
    expect(onFilter).toHaveBeenCalledWith('info');
  });

  it('collapses after six items and filters by module', async () => {
    const many = Array.from({ length: 8 }, (_, i) => item({ id: `r${i}`, key: `r${i}`, title: `RFI ${i}` }));
    renderIt({ items: [...many, item({ id: 'd', key: 'd', type: 'drawing', title: 'GA plan' })] });
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by module' }));
    await userEvent.click(screen.getByRole('option', { name: 'Drawing' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'GA plan' })).toHaveAttribute('href', expect.stringMatching(/^\/projects\/p1\/site-drawings\?drawing=/));
  });

  it('labels a document under review as a Document and opens it on its category tab', () => {
    renderIt({ items: [item({ id: 'm1', key: 'm1', type: 'drawing', recordType: 'METHOD_STATEMENT', reference: 'MS-004', title: 'Chiller lifting', label: 'Method Statements: awaiting review' })] });
    const row = screen.getByRole('listitem');
    expect(within(row).getByText('Document')).toBeInTheDocument();
    expect(within(row).getByText('· Method Statements: awaiting review')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chiller lifting' })).toHaveAttribute('href', '/projects/p1/site-drawings?category=METHOD_STATEMENT&drawing=m1');
  });

  it('shows how long an undated item has waited', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    renderIt({ items: [item({ since: '2026-12-20T09:00:00Z' })] });
    expect(screen.getByText('3h ago')).toBeInTheDocument();
    vi.useRealTimers();
  });
});
