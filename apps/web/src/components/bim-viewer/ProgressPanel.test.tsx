import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { ProgressPanel } from './ProgressPanel';
import { getLevelProgressSummary, upsertZoneProgress } from '../../lib/api/bim.api';

vi.mock('../../lib/api/bim.api', () => ({ getLevelProgressSummary: vi.fn(), upsertZoneProgress: vi.fn() }));

const levels = [
  { levelId: 'l1', levelName: 'Ground', buildingId: 'b1', buildingName: 'Villa A', elementComplete: 3, elementTotal: 10, elementCompletionPct: 30, zoneStatus: 'in_progress', zoneCompletionPct: 40 },
  { levelId: 'l2', levelName: 'Roof', buildingId: 'b1', buildingName: 'Villa A', elementComplete: 0, elementTotal: 0, elementCompletionPct: null, zoneStatus: null, zoneCompletionPct: null },
  { levelId: 'l3', levelName: 'Ground', buildingId: 'b2', buildingName: 'Villa B', elementComplete: 5, elementTotal: 5, elementCompletionPct: 100, zoneStatus: null, zoneCompletionPct: null },
];

beforeEach(() => vi.clearAllMocks());

describe('ProgressPanel', () => {
  it('shows an empty message with no levels', async () => {
    vi.mocked(getLevelProgressSummary).mockResolvedValue([]);
    renderWithProviders(<ProgressPanel projectId="p1" />);
    expect(await screen.findByText('No levels found for this project.')).toBeInTheDocument();
  });

  it('groups levels by building with element and zone progress', async () => {
    vi.mocked(getLevelProgressSummary).mockResolvedValue(levels as never);
    renderWithProviders(<ProgressPanel projectId="p1" />);
    expect(await screen.findByText('3/10 (30%)')).toBeInTheDocument();
    expect(screen.getByText('0/0 (0%)')).toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText(/\(40%\)/)).toBeInTheDocument();
    expect(screen.getAllByText('Villa B')).toHaveLength(2);
  });

  it('saves a zone status and completion for a level', async () => {
    vi.mocked(getLevelProgressSummary).mockResolvedValue(levels as never);
    vi.mocked(upsertZoneProgress).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithProviders(<ProgressPanel projectId="p1" />);
    await screen.findByText('0/0 (0%)');
    await user.click(screen.getAllByRole('button', { name: 'Set zone status' })[1]);
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Complete' }));
    await user.type(screen.getByPlaceholderText('Completion %'), '100');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(upsertZoneProgress).toHaveBeenCalledWith('p1', 'l2', { status: 'complete', completionPct: 100 }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
  });

  it('reports a failed save', async () => {
    vi.mocked(getLevelProgressSummary).mockResolvedValue(levels as never);
    vi.mocked(upsertZoneProgress).mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    renderWithProviders(<ProgressPanel projectId="p1" />);
    await screen.findByText('3/10 (30%)');
    await user.click(screen.getAllByRole('button', { name: 'Set zone status' })[0]);
    expect(screen.getByPlaceholderText('Completion %')).toHaveValue(40);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Failed to save. Try again.')).toBeInTheDocument();
    expect(upsertZoneProgress).toHaveBeenCalledWith('p1', 'l1', { status: 'in_progress', completionPct: 40 });
  });
});
