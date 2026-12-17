/**
 * Drawing sidebar logic shared by the Floor Plans and Captures pages: each
 * drawing is located in the project hierarchy by its levelId, filtered,
 * then grouped building → level with an "Unassigned" bucket at the end.
 * Everything runs client-side against the one listDrawings() fetch.
 */
import { useMemo } from 'react';
import type { Drawing } from './api/drawings.api';
import type { ProjectHierarchy } from './api/projects.api';

type Level = ProjectHierarchy['levels'][number];

export type LocatedDrawing = Drawing & { building?: ProjectHierarchy; level?: Level };

export interface DrawingLevelGroup { level?: Level; drawings: LocatedDrawing[] }
export interface DrawingBuildingGroup { building: ProjectHierarchy; levelGroups: DrawingLevelGroup[] }
export interface GroupedDrawings { buildingGroups: DrawingBuildingGroup[]; unassigned: LocatedDrawing[] }

export interface DrawingFilters {
  buildingId: string;
  levelId: string;
  search: string;
  /** Only the Floor Plans page filters by drawing type. */
  drawingType?: string;
}

/**
 * A drawing with no levelId, or one pointing at a level no longer in the
 * tree (a deleted level), stays unlocated and lands in "Unassigned".
 */
export function locateDrawings(drawings: Drawing[], hierarchy: ProjectHierarchy[]): LocatedDrawing[] {
  return drawings.map((d) => {
    if (!d.levelId) return d;
    for (const building of hierarchy) {
      const level = building.levels.find((l) => l.id === d.levelId);
      if (level) return { ...d, building, level };
    }
    return d;
  });
}

export function filterDrawings(drawings: LocatedDrawing[], filters: DrawingFilters): LocatedDrawing[] {
  const search = filters.search.trim().toLowerCase();
  return drawings.filter((d) => {
    if (filters.buildingId && d.building?.id !== filters.buildingId) return false;
    if (filters.levelId && d.levelId !== filters.levelId) return false;
    if (filters.drawingType && d.drawingType !== filters.drawingType) return false;
    if (search && !d.title.toLowerCase().includes(search)) return false;
    return true;
  });
}

/**
 * Buildings follow hierarchy order (stable as filters change); levels sort by
 * levelOrder with level-less drawings last; unlocated drawings are never hidden.
 */
export function groupDrawingsByLocation(drawings: LocatedDrawing[], hierarchy: ProjectHierarchy[]): GroupedDrawings {
  const byBuilding = new Map<string, Map<string, DrawingLevelGroup>>();
  const unassigned: LocatedDrawing[] = [];

  for (const d of drawings) {
    if (!d.building) {
      unassigned.push(d);
      continue;
    }
    let levels = byBuilding.get(d.building.id);
    if (!levels) byBuilding.set(d.building.id, (levels = new Map()));
    const key = d.level?.id ?? '';
    let group = levels.get(key);
    if (!group) levels.set(key, (group = { level: d.level, drawings: [] }));
    group.drawings.push(d);
  }

  const buildingGroups = hierarchy.flatMap((building) => {
    const levels = byBuilding.get(building.id);
    if (!levels) return [];
    const levelGroups = [...levels.values()].sort(
      (a, b) => (a.level?.levelOrder ?? Infinity) - (b.level?.levelOrder ?? Infinity),
    );
    return [{ building, levelGroups }];
  });

  return { buildingGroups, unassigned };
}

export function sortedLevels(hierarchy: ProjectHierarchy[], buildingId: string): Level[] {
  const building = hierarchy.find((b) => b.id === buildingId);
  return [...(building?.levels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder);
}

export function useDrawingBrowser(drawings: Drawing[] | undefined, hierarchy: ProjectHierarchy[], filters: DrawingFilters) {
  const { buildingId, levelId, search, drawingType } = filters;
  const located = useMemo(() => locateDrawings(drawings ?? [], hierarchy), [drawings, hierarchy]);
  const filteredDrawings = useMemo(
    () => filterDrawings(located, { buildingId, levelId, search, drawingType }),
    [located, buildingId, levelId, search, drawingType],
  );
  const groupedDrawings = useMemo(() => groupDrawingsByLocation(filteredDrawings, hierarchy), [filteredDrawings, hierarchy]);
  const levelOptions = useMemo(() => sortedLevels(hierarchy, buildingId), [hierarchy, buildingId]);
  return { filteredDrawings, groupedDrawings, levelOptions };
}
