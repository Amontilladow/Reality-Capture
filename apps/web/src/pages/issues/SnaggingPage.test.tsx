import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import SnaggingPage from './SnaggingPage';
import * as snagApi from '../../lib/api/snagging.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/snagging.api', () => ({ listSnagItems: vi.fn(), getSnagSummary: vi.fn(), bulkDeleteSnagItems: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getMembers: vi.fn(), getHierarchy: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/snagging/SnagItemFormModal', () => ({
  SnagItemFormModal: ({ open, snag }: { open: boolean; snag?: { title: string } }) => (open ? <div role="dialog">{snag ? `Editing ${snag.title}` : 'New snag form'}</div> : null),
}));
vi.mock('../../components/snagging/SnagDetail', () => ({
  SnagDetail: ({ snagId, onBack }: { snagId: string; onBack: () => void }) => (
    <div>
      Detail of {snagId}
      <button onClick={onBack}>Back to list</button>
    </div>
  ),
}));

const hierarchy = [
  { id: 'b1', name: 'Villa A', levels: [{ id: 'l2', name: 'First floor', levelOrder: 2 }, { id: 'l1', name: 'Ground', levelOrder: 1 }] },
  { id: 'b2', name: 'Villa B', levels: [] },
];
const snag = (over: Partial<snagApi.SnagListItem>) => ({
  id: 's1', snagNumber: 'SNG-001', title: 'Chipped tile', status: 'open', priority: 'high', location: 'Kitchen', trade: 'Tiling',
  buildingId: null, levelId: null, dueDate: null, ...over,
}) as unknown as snagApi.SnagListItem;

function renderPage(route = '/projects/p1/snagging') {
  return renderWithProviders(<SnaggingPage />, { route, path: '/projects/:projectId/snagging' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Yamm Beach Villas' } as never);
  vi.mocked(projectsApi.getMembers).mockResolvedValue([]);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue(hierarchy as never);
  vi.mocked(snagApi.getSnagSummary).mockResolvedValue({ total: 4, open: 2, fixed: 1, verified: 1, overdue: 1 });
});

describe('SnaggingPage', () => {
  it('shows the empty state and loads open snags first', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage();
    expect(await screen.findByText(/No snag items yet/)).toBeInTheDocument();
    expect(snagApi.listSnagItems).toHaveBeenCalledWith('p1', { page: 1, perPage: 100, status: 'open' });
    expect(await screen.findByText('Yamm Beach Villas')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toHaveClass('text-danger');
  });

  it('groups snags by building and level, unassigned last', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({
      data: [
        snag({ id: 's1', title: 'Chipped tile', buildingId: 'b1', levelId: 'l2' }),
        snag({ id: 's2', snagNumber: 'SNG-002', title: 'Loose socket', buildingId: 'b1', levelId: 'l1' }),
        snag({ id: 's3', snagNumber: 'SNG-003', title: 'Paint drip', buildingId: 'gone' }),
      ],
      meta: undefined,
    } as never);
    renderPage();
    const table = (await screen.findAllByRole('table'))[0];
    const rows = within(table).getAllByRole('row').map((r) => r.textContent);
    expect(rows[1]).toBe('Ground');
    expect(rows[2]).toContain('Loose socket');
    expect(rows[3]).toBe('First floor');
    expect(rows[4]).toContain('Chipped tile');
    expect(screen.getByText('Villa A', { selector: 'summary' })).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(screen.queryByText('Villa B', { selector: 'summary' })).not.toBeInTheDocument();
  });

  it('switches status tab and refetches', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [], meta: undefined } as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/No snag items yet/);
    await user.click(screen.getByRole('tab', { name: /Fixed/ }));
    await waitFor(() => expect(snagApi.listSnagItems).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, status: 'fixed' }));
    await user.click(screen.getByRole('tab', { name: /All/ }));
    await waitFor(() => expect(snagApi.listSnagItems).toHaveBeenLastCalledWith('p1', { page: 1, perPage: 100, status: undefined }));
  });

  it('filters by building and shows the no-match state', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [snag({ buildingId: 'b1', levelId: 'l1' })], meta: undefined } as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Chipped tile');
    expect(screen.getByRole('combobox', { name: 'Level' })).toHaveTextContent('Pick a building first');
    await user.click(screen.getByRole('combobox', { name: 'Building' }));
    await user.click(await screen.findByRole('option', { name: 'Villa B' }));
    expect(await screen.findByText('No snag items match these filters.')).toBeInTheDocument();
  });

  it('bulk-deletes selected snags after confirmation and shows API errors', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({
      data: [snag({ id: 's1' }), snag({ id: 's2', snagNumber: 'SNG-002', title: 'Loose socket' })], meta: undefined,
    } as never);
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(snagApi.bulkDeleteSnagItems).mockRejectedValue(new Error('Not allowed'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Select SNG-001'));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Select all shown'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 2 snag item(s)? This cannot be undone.');
    await waitFor(() => expect(snagApi.bulkDeleteSnagItems).toHaveBeenCalledWith('p1', ['s1', 's2']));
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
  });

  it('does not delete when the confirmation is declined', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [snag({})], meta: undefined } as never);
    vi.mocked(confirmDialog).mockResolvedValue(false);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Select SNG-001'));
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
    expect(snagApi.bulkDeleteSnagItems).not.toHaveBeenCalled();
  });

  it('opens a snag detail from a row, deep links by snagId, and opens the create form', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [snag({})], meta: undefined } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /New snag item/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('New snag form');
    const table = (await screen.findAllByRole('table'))[0];
    await user.click(within(table).getByText('Chipped tile'));
    expect(screen.getByText('Detail of s1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(await screen.findAllByText('Chipped tile')).not.toHaveLength(0);
  });

  it('opens the detail straight from a snagId link', async () => {
    vi.mocked(snagApi.listSnagItems).mockResolvedValue({ data: [], meta: undefined } as never);
    renderPage('/projects/p1/snagging?snagId=s42');
    expect(screen.getByText('Detail of s42')).toBeInTheDocument();
  });
});
