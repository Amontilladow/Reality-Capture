import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DrawingGroupList } from './DrawingGroupList';
import { groupDrawingsByLocation, locateDrawings } from '../../lib/drawing-groups';
import type { Drawing } from '../../lib/api/drawings.api';
import type { ProjectHierarchy } from '../../lib/api/projects.api';

const hierarchy = [{ id: 'b1', name: 'Tower A', levels: [{ id: 'l1', name: 'Level 1', levelOrder: 1, locations: [] }] }] as unknown as ProjectHierarchy[];
const drawings = [
  { id: 'd1', title: 'L1 plan', levelId: 'l1' },
  { id: 'd2', title: 'Site plan' },
] as Drawing[];
const groups = groupDrawingsByLocation(locateDrawings(drawings, hierarchy), hierarchy);

describe('DrawingGroupList', () => {
  it('groups drawings under building and level, with an Unassigned group', () => {
    render(<DrawingGroupList groups={groups} activeDrawingId={null} onSelect={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('Tower A')).toBeInTheDocument();
    expect(screen.getByText('Level 1')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });

  it('opens a drawing on click and deletes from its row', () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    render(<DrawingGroupList groups={groups} activeDrawingId="d1" onSelect={onSelect} onDelete={onDelete} />);
    fireEvent.click(screen.getByText('Site plan'));
    expect(onSelect).toHaveBeenCalledWith('d2');
    fireEvent.click(screen.getAllByTitle('Delete drawing')[0]);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('in selection mode, toggles instead of opening and hides delete', () => {
    const onSelect = vi.fn();
    const onToggleSelect = vi.fn();
    render(
      <DrawingGroupList groups={groups} activeDrawingId={null} onSelect={onSelect} onDelete={vi.fn()}
        selecting selectedIds={new Set(['d2'])} onToggleSelect={onToggleSelect} />,
    );
    expect(screen.queryByTitle('Delete drawing')).toBeNull();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, true]);
    fireEvent.click(screen.getByText('L1 plan'));
    expect(onToggleSelect).toHaveBeenCalledWith('d1');
    expect(onSelect).not.toHaveBeenCalled();
  });
});
