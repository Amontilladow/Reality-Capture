import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { canDeleteBuildingByRole } from '@engineeringos/types';
import { HierarchyTree } from './HierarchyTree';

const buildings = [{ id: 'b1', name: 'M19D', levels: [] }] as never;

describe('building delete', () => {
  it('shows a Delete button only when a handler is supplied and passes id and name', () => {
    const onDelete = vi.fn();
    const { rerender } = render(<HierarchyTree buildings={buildings} onSelectLocation={() => {}} />);
    expect(screen.queryByRole('button', { name: /delete building/i })).toBeNull();
    rerender(<HierarchyTree buildings={buildings} onSelectLocation={() => {}} onDeleteBuilding={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete building M19D' }));
    expect(onDelete).toHaveBeenCalledWith('b1', 'M19D');
  });

  it('allows exactly the requested company roles', () => {
    for (const r of ['super_admin', 'technical_coordinator', 'technical_manager', 'bim_coordinator', 'bim_lead', 'bim_manager'])
      expect(canDeleteBuildingByRole(r as never)).toBe(true);
    expect(canDeleteBuildingByRole('site_engineer' as never)).toBe(false);
  });
});
