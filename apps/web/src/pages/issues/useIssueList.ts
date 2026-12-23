import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { usePage } from '../../lib/hooks/use-page';
import { listIssues, getIssueSummary, type IssueListItem } from '../../lib/api/issues.api';
import { getAssignableMembers, getHierarchy, type ProjectHierarchy } from '../../lib/api/projects.api';
import { issueKeys } from '../../lib/issue-queries';
import { projectKeys } from '../../lib/query-keys';
import type { IssueFilters } from './useIssueFilters';

type IssueWithLocation = IssueListItem & {
  _building?: ProjectHierarchy;
  _level?: ProjectHierarchy['levels'][number];
};

// The Issues list's reads (members, hierarchy, summary counts and the
// filtered, paginated list) and the building/level grouping of what came back.
export function useIssueList(projectId: string | undefined, filters: IssueFilters) {
  const {
    status, priority, quickFilter, debouncedSearch, assignedTo, discipline, dateFrom, dateTo, buildingFilter, levelFilter,
  } = filters;

  const membersQuery = useQuery({
    queryKey: projectKeys.assignableMembers(projectId),
    queryFn: () => getAssignableMembers(projectId!),
    enabled: Boolean(projectId),
  });

  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId),
  });

  const summaryQuery = useQuery({
    queryKey: issueKeys.summary(projectId),
    queryFn: () => getIssueSummary(projectId!),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage([...issueKeys.lists(projectId), status, priority, quickFilter, debouncedSearch, assignedTo, discipline, dateFrom, dateTo, buildingFilter, levelFilter]);
  const issuesQuery = useQuery({
    queryKey: [...issueKeys.lists(projectId), status, priority, quickFilter, debouncedSearch, assignedTo, discipline, dateFrom, dateTo, buildingFilter, levelFilter, page],
    queryFn: () =>
      listIssues(projectId!, {
        page, perPage: 100,
        status: status || undefined,
        priority: priority || (quickFilter === 'critical' ? 'critical' : undefined),
        overdue: quickFilter === 'overdue' ? true : undefined,
        myIssues: quickFilter === 'mine' ? true : undefined,
        openOnly: quickFilter === 'open' && !status ? true : undefined,
        search: debouncedSearch || undefined,
        assignedTo: assignedTo || undefined,
        discipline: discipline || undefined,
        buildingId: buildingFilter || undefined,
        levelId: levelFilter || undefined,
        dateFrom: dateFrom ? new Date(dateFrom).toISOString() : undefined,
        dateTo: dateTo ? new Date(dateTo).toISOString() : undefined,
      }),
    enabled: Boolean(projectId),
  });

  const hierarchy = useMemo(() => hierarchyQuery.data ?? [], [hierarchyQuery.data]);

  // Resolves each issue's building/level objects from the hierarchy tree
  // (for level-order sorting): an issue whose buildingId/levelId points
  // at a building/level no longer in the tree (deleted) resolves the same
  // as one with no building at all, and falls into "Unassigned" below.
  const issuesWithLocation = useMemo<IssueWithLocation[]>(() => {
    return (issuesQuery.data?.data ?? []).map((issue) => {
      if (!issue.buildingId) return issue;
      const building = hierarchy.find((b) => b.id === issue.buildingId);
      if (!building) return issue;
      const level = issue.levelId ? building.levels.find((l) => l.id === issue.levelId) : undefined;
      return { ...issue, _building: building, _level: level };
    });
  }, [issuesQuery.data, hierarchy]);

  const levelOptionsForFilter = useMemo(() => {
    const building = hierarchy.find((b) => b.id === buildingFilter);
    return [...(building?.levels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder);
  }, [hierarchy, buildingFilter]);


  // Grouped for render: buildings in hierarchy order, levels within each
  // sorted by levelOrder (not name), "Unassigned" bucket last; same
  // structure as FloorPlanViewer.tsx's groupedDrawings.
  const groupedIssues = useMemo(() => {
    const byBuilding = new Map<string, Map<string, { level?: ProjectHierarchy['levels'][number]; issues: IssueWithLocation[] }>>();
    const unassigned: IssueWithLocation[] = [];

    for (const issue of issuesWithLocation) {
      if (!issue._building) {
        unassigned.push(issue);
        continue;
      }
      if (!byBuilding.has(issue._building.id)) byBuilding.set(issue._building.id, new Map());
      const levelMap = byBuilding.get(issue._building.id)!;
      const levelKey = issue._level?.id ?? '__no-level__';
      if (!levelMap.has(levelKey)) levelMap.set(levelKey, { level: issue._level, issues: [] });
      levelMap.get(levelKey)!.issues.push(issue);
    }

    const buildingGroups = hierarchy
      .filter((b) => byBuilding.has(b.id))
      .map((b) => ({
        building: b,
        levelGroups: [...byBuilding.get(b.id)!.values()].sort(
          (a, b2) => (a.level?.levelOrder ?? Infinity) - (b2.level?.levelOrder ?? Infinity),
        ),
      }));

    return { buildingGroups, unassigned };
  }, [issuesWithLocation, hierarchy]);

  // Sections of the list: building and level, "No location" last; the
  // header is left out when everything sits in a single location-less group.
  const sections = [
    ...groupedIssues.buildingGroups.flatMap(({ building, levelGroups }) =>
      levelGroups.map(({ level, issues }) => ({
        key: `${building.id}:${level?.id ?? '__no-level__'}`,
        label: `${building.name} · ${level?.name ?? 'No level'}`,
        issues,
      })),
    ),
    ...(groupedIssues.unassigned.length > 0 ? [{ key: '__none__', label: 'No location', issues: groupedIssues.unassigned }] : []),
  ];
  const showSectionHeaders = !(sections.length === 1 && sections[0].key === '__none__');

  return {
    membersQuery, hierarchyQuery, summaryQuery, issuesQuery, page, setPage,
    hierarchy, issuesWithLocation, levelOptionsForFilter, groupedIssues, sections, showSectionHeaders,
  };
}
