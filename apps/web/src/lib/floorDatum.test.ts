import { describe, it, expect } from 'vitest';
import { floorForBases, median, storeyElements } from './floorDatum';

const floors = [{ id: '1', name: 'Ground', y: -3.2 }, { id: '2', name: 'First', y: 0 }];

describe('floor datum', () => {
  it('takes the storey of the clicked wall, whatever height it was clicked at', () => {
    expect(floorForBases(floors, [-3.2, -3.2, -3.2])?.name).toBe('Ground');
    expect(floorForBases(floors, [0, 0.02])?.name).toBe('First');
  });

  it('handles windows, slabs and elements below the lowest floor', () => {
    expect(floorForBases(floors, [-2.3])?.name).toBe('Ground');
    expect(floorForBases(floors, [-3.45])?.name).toBe('Ground');
    expect(floorForBases(floors, [-0.25])?.name).toBe('First');
    expect(floorForBases(floors, [-4.5])?.name).toBe('Ground');
    expect(floorForBases([], [0])).toBeNull();
  });

  it('collects each storey\'s elements from the spatial tree, including those inside rooms', () => {
    const tree = { category: 'IFCBUILDINGSTOREY', children: [{ localId: 19, children: [
      { category: 'IFCWALL', children: [{ localId: 61 }, { localId: 80 }] },
      { category: 'IFCSPACE', children: [{ localId: 5, children: [{ category: 'IFCCOLUMN', children: [{ localId: 7 }] }] }] },
    ] }] };
    expect(storeyElements(tree)).toEqual([{ localId: 19, elements: [
      { localId: 61, category: 'IFCWALL' }, { localId: 80, category: 'IFCWALL' }, { localId: 7, category: 'IFCCOLUMN' },
    ] }]);
  });

  it('ignores a stray low wall', () => {
    expect(median([-3.2, -4.4, -3.2])).toBe(-3.2);
  });
});
