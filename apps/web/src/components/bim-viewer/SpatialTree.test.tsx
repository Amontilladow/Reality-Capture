import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SpatialTree } from './SpatialTree';
import type { BimSpatialNode } from '../../lib/api/bim.api';

const nodes = [
  { id: 'site', parentId: null, ifcGuid: 'gs', name: 'Site', ifcType: 'IFCSITE', elementCount: 0 },
  { id: 'bld', parentId: 'site', ifcGuid: 'gb', name: 'Villa A', ifcType: 'IFCBUILDING', elementCount: 0 },
  { id: 'l1', parentId: 'bld', ifcGuid: 'gl1', name: null, ifcType: 'IFCBUILDINGSTOREY', elementCount: 42 },
  { id: 'orphan', parentId: 'missing', ifcGuid: 'go', name: 'Loose storey', ifcType: 'IFCBUILDINGSTOREY', elementCount: 3 },
] as unknown as BimSpatialNode[];

describe('SpatialTree', () => {
  it('shows an empty message', () => {
    render(<SpatialTree nodes={[]} selectedId={null} onSelect={vi.fn()} />);
    expect(screen.getByText('No spatial hierarchy found in this model.')).toBeInTheDocument();
  });

  it('nests nodes under their parents, treats orphans as roots and selects on click', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<SpatialTree nodes={nodes} selectedId="bld" onSelect={onSelect} />);
    expect(screen.getByText('BUILDINGSTOREY')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('Loose storey')).toBeInTheDocument();
    expect(screen.getByText('Villa A').parentElement).toHaveClass('text-blueprint');
    await user.click(screen.getByText('Loose storey'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'orphan', ifcGuid: 'go' }));
  });

  it('collapses a branch without selecting it', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<SpatialTree nodes={nodes} selectedId={null} onSelect={onSelect} />);
    const toggles = screen.getAllByRole('button', { name: '▾' });
    await user.click(toggles[0]);
    expect(screen.queryByText('Villa A')).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '▸' }));
    expect(screen.getByText('Villa A')).toBeInTheDocument();
  });
});
