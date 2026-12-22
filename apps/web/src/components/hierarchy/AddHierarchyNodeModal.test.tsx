import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ createBuilding: vi.fn(), createLevel: vi.fn(), createLocation: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => api);
import { AddHierarchyNodeModal } from './AddHierarchyNodeModal';

function renderIt(props: { kind: 'building' | 'level' | 'location'; buildingId?: string; levelId?: string }) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const onClose = vi.fn();
  render(<QueryClientProvider client={qc}><AddHierarchyNodeModal open onClose={onClose} projectId="p1" {...props} /></QueryClientProvider>);
  return onClose;
}

describe('AddHierarchyNodeModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.createBuilding.mockResolvedValue({});
    api.createLevel.mockResolvedValue({});
    api.createLocation.mockResolvedValue({});
  });

  it('requires a name', async () => {
    renderIt({ kind: 'building' });
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(api.createBuilding).not.toHaveBeenCalled();
  });

  it('creates a building with its code', async () => {
    const onClose = renderIt({ kind: 'building' });
    expect(screen.getByRole('heading', { name: 'Add building' })).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', 'Tower B');
    await userEvent.type(screen.getByLabelText('Name'), 'Tower B');
    await userEvent.type(screen.getByLabelText('Code'), 'TWR-B');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.createBuilding).toHaveBeenCalledWith('p1', { name: 'Tower B', code: 'TWR-B' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('creates a level with numeric order and elevation, order defaulting to 0', async () => {
    renderIt({ kind: 'level', buildingId: 'b1' });
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name'), 'Level 10');
    await userEvent.type(screen.getByLabelText('Elevation (m)'), '34.5');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.createLevel).toHaveBeenCalledWith('p1', 'b1', { name: 'Level 10', elevationM: 34.5, levelOrder: 0 }));
  });

  it('creates a location under its building and level', async () => {
    renderIt({ kind: 'location', buildingId: 'b1', levelId: 'l1' });
    await userEvent.type(screen.getByLabelText('Name'), 'NE corner');
    await userEvent.type(screen.getByLabelText('Description'), 'Near core');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.createLocation).toHaveBeenCalledWith('p1', 'b1', 'l1', { name: 'NE corner', description: 'Near core' }));
  });

  it('errors when the parent is missing', async () => {
    const onClose = renderIt({ kind: 'location', buildingId: 'b1' });
    await userEvent.type(screen.getByLabelText('Name'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Missing parent for this node.')).toBeInTheDocument();
    expect(api.createLocation).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
