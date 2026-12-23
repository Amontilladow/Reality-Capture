import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import SavedItemsPage from './SavedItemsPage';
import { listSaved, unsaveItem, type SavedItem } from '../../lib/api/workspace.api';

vi.mock('../../lib/api/workspace.api', () => ({ listSaved: vi.fn(), unsaveItem: vi.fn() }));

const saved = [
  { id: 's1', itemType: 'rfi', itemId: 'r1', projectId: 'p1', projectName: 'YBV', label: 'RFI-012 Waterproofing', note: 'check Monday', createdAt: '2026-12-01T00:00:00Z', missing: false },
  { id: 's2', itemType: 'issue', itemId: 'i9', projectId: 'p1', projectName: 'YBV', label: 'ISS-9 Sleeve clash', createdAt: '2026-12-02T00:00:00Z', missing: true },
  { id: 's3', itemType: 'task', itemId: 't1', projectId: null, projectName: null, label: 'Sign letter', createdAt: '2026-12-03T00:00:00Z', missing: false },
] as unknown as SavedItem[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSaved).mockResolvedValue(saved);
  vi.mocked(unsaveItem).mockResolvedValue({} as never);
});

describe('SavedItemsPage', () => {
  it('groups saved items by project and links to live records', async () => {
    renderWithProviders(<SavedItemsPage />);
    expect(await screen.findByRole('heading', { name: 'YBV' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Personal' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RFI-012 Waterproofing' })).toHaveAttribute('href', '/projects/p1/rfis/r1');
    expect(screen.getByRole('link', { name: 'Sign letter' })).toHaveAttribute('href', '/projects/my-tasks?task=t1');
    expect(screen.getByText(/check Monday/)).toBeInTheDocument();
  });

  it('marks deleted records and removes an item', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SavedItemsPage />);
    expect(await screen.findByText('ISS-9 Sleeve clash')).toHaveClass('line-through');
    expect(screen.queryByRole('link', { name: 'ISS-9 Sleeve clash' })).not.toBeInTheDocument();
    expect(screen.getByText('This record was deleted. You can remove it from your list.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    await waitFor(() => expect(unsaveItem).toHaveBeenCalledWith('issue', 'i9'));
  });

  it('shows empty and error states', async () => {
    vi.mocked(listSaved).mockResolvedValueOnce([]);
    const view = renderWithProviders(<SavedItemsPage />);
    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument();
    view.unmount();
    vi.mocked(listSaved).mockRejectedValueOnce(new Error('down'));
    renderWithProviders(<SavedItemsPage />);
    expect(await screen.findByText("Couldn't load your saved items.")).toBeInTheDocument();
  });
});
