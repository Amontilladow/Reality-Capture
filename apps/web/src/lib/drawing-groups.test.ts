import { describe, expect, it } from 'vitest';
import type { Drawing } from './api/drawings.api';
import type { ProjectHierarchy } from './api/projects.api';
import { filterDrawings, groupDrawingsByLocation, locateDrawings, sortedLevels } from './drawing-groups';

const level = (id: string, levelOrder: number) => ({ id, name: id, levelOrder, locations: [] });
const hierarchy = [
  { id: 'b1', name: 'Tower', levels: [level('l2', 2), level('l1', 1)] },
  { id: 'b2', name: 'Podium', levels: [level('p1', 1)] },
] as unknown as ProjectHierarchy[];
const drawing = (id: string, levelId?: string, drawingType?: string) =>
  ({ id, title: `Plan ${id}`, levelId, drawingType }) as Drawing;

describe('drawing-groups', () => {
  const located = locateDrawings(
    [drawing('a', 'l2', 'arch'), drawing('b', 'l1'), drawing('c', 'p1', 'mep'), drawing('d'), drawing('e', 'gone')],
    hierarchy,
  );

  it('locates drawings by level and leaves unknown levels unlocated', () => {
    expect(located.map((d) => d.building?.id)).toEqual(['b1', 'b1', 'b2', undefined, undefined]);
  });

  it('groups by building in hierarchy order and levels by levelOrder', () => {
    const groups = groupDrawingsByLocation(located, hierarchy);
    expect(groups.buildingGroups.map((g) => g.building.id)).toEqual(['b1', 'b2']);
    expect(groups.buildingGroups[0].levelGroups.map((g) => g.level?.id)).toEqual(['l1', 'l2']);
    expect(groups.unassigned.map((d) => d.id)).toEqual(['d', 'e']);
  });

  it('filters by building, level, type and case-insensitive title', () => {
    const base = { buildingId: '', levelId: '', search: '' };
    expect(filterDrawings(located, { ...base, buildingId: 'b1' }).map((d) => d.id)).toEqual(['a', 'b']);
    expect(filterDrawings(located, { ...base, levelId: 'p1' }).map((d) => d.id)).toEqual(['c']);
    expect(filterDrawings(located, { ...base, drawingType: 'arch' }).map((d) => d.id)).toEqual(['a']);
    expect(filterDrawings(located, { ...base, search: '  PLAN D ' }).map((d) => d.id)).toEqual(['d']);
  });

  it('lists a building\'s levels in order', () => {
    expect(sortedLevels(hierarchy, 'b1').map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(sortedLevels(hierarchy, '')).toEqual([]);
  });
});
