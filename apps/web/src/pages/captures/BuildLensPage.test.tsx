import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import BuildLensPage from './BuildLensPage';
import { listAllProjectCaptures } from '../../lib/api/buildlens.api';
import { bulkDeleteCaptures } from '../../lib/api/captures.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

vi.mock('../../lib/api/buildlens.api', () => ({ listAllProjectCaptures: vi.fn() }));
vi.mock('../../lib/api/captures.api', () => ({ bulkDeleteCaptures: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn(), getHierarchy: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));

const hierarchy = [
  { id: 'b1', name: 'Villa A', levels: [{ id: 'l1', name: 'Ground', levelOrder: 1, locations: [{ id: 'loc1', name: 'Lobby' }, { id: 'empty', name: 'Store' }] }] },
  { id: 'b2', name: 'Villa B', levels: [{ id: 'l2', name: 'Roof', levelOrder: 1, locations: [{ id: 'nothing' }] }] },
];
const captures = [
  { id: 'c1', locationId: 'loc1', locationName: 'Lobby', capturedAt: '2026-11-01T08:00:00Z' },
  { id: 'c2', locationId: 'loc1', locationName: 'Lobby', capturedAt: '2026-12-01T08:00:00Z' },
  { id: 'c3', locationId: 'pinA', locationName: 'Alpha pin', capturedAt: '2026-10-01T08:00:00Z' },
  { id: 'c4', locationId: 'pinB', locationName: '', buildingName: 'Villa C', levelName: 'L1', capturedAt: '2026-12-10T08:00:00Z' },
  { id: 'c5', locationId: null, capturedAt: '2026-12-10T08:00:00Z' },
];

function renderPage() {
  return renderWithProviders(<BuildLensPage />, {
    route: '/projects/p1/buildlens', path: '/projects/:projectId/buildlens',
    extraRoutes: { '/projects/:projectId/buildlens/:locationId': <div>Location timeline</div>, '/projects/:projectId/captures': <div>Captures page</div> },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue(hierarchy as never);
  vi.mocked(listAllProjectCaptures).mockResolvedValue(captures as never);
});

describe('BuildLensPage', () => {
  it('shows the empty state when no location has captures', async () => {
    vi.mocked(listAllProjectCaptures).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/No location has any captures yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument();
  });

  it('nests located captures under building and level, hides empty branches and notes unlinked captures', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('button', { name: 'Villa A' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Villa B' })).not.toBeInTheDocument();
    expect(screen.getByTestId('buildlens-unlinked-note')).toHaveTextContent('1 capture is not linked to a location');
    await user.click(screen.getByRole('button', { name: 'Villa A' }));
    await user.click(screen.getByRole('button', { name: 'Ground' }));
    expect(screen.getByText('2 captures · most recent 01 Dec 2026')).toBeInTheDocument();
    expect(screen.queryByText('Store')).not.toBeInTheDocument();
  });

  it('lists unassigned locations sorted by most recent or A to Z', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Unassigned');
    const labels = () => screen.getAllByText(/Alpha pin|Villa C · L1/).map((n) => n.textContent);
    expect(labels()).toEqual(['Villa C · L1', 'Alpha pin']);
    await user.click(screen.getByRole('button', { name: 'A to Z' }));
    expect(labels()).toEqual(['Alpha pin', 'Villa C · L1']);
    await user.click(screen.getByRole('button', { name: 'Most recent' }));
    expect(labels()).toEqual(['Villa C · L1', 'Alpha pin']);
  });

  it('opens a location timeline', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Alpha pin'));
    expect(await screen.findByText('Location timeline')).toBeInTheDocument();
  });

  it('goes to Captures to pin a camera location', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: '+ Pin a camera location' }));
    expect(await screen.findByText('Captures page')).toBeInTheDocument();
  });

  it('deletes every capture at the selected locations after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(bulkDeleteCaptures).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Villa A' }));
    await user.click(screen.getByRole('button', { name: 'Ground' }));
    await user.click(screen.getByText('Lobby'));
    await user.click(screen.getByText('Alpha pin'));
    expect(screen.getByText('2 locations selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(confirmDialog).toHaveBeenCalledWith('Delete 3 capture(s) across 2 location(s)? This cannot be undone.');
    await waitFor(() => expect(bulkDeleteCaptures).toHaveBeenCalledWith('p1', ['c1', 'c2', 'c3']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument());
  });

  it('shows a bulk delete error', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(bulkDeleteCaptures).mockRejectedValue(new Error('Captures are locked'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Select' }));
    await user.click(screen.getByText('Alpha pin'));
    await user.click(screen.getByRole('button', { name: /Delete selected/ }));
    expect(await screen.findByText('Captures are locked')).toBeInTheDocument();
  });
});
