import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getProject, getMembers } from '../../lib/api/projects.api';
import {
  getRiskSummary, getTopRisks, getEmergingRisks, getRiskByDiscipline, getRiskClusters, getRiskDataAvailability, listRisks,
  getMatrixDiscrepancies, getRiskHeatmap, getRiskMovement,
} from '../../lib/api/risk.api';
import { projectKeys, riskKeys } from '../../lib/query-keys';
import { isOpenRiskStatus, ownerNameMap } from './riskDisplay';

// Every read behind the Risk dashboard, plus the counts several panels share.
// RiskIntelligenceSection calls this once and hands the pieces to its panels.
export function useRiskIntelligenceData(projectId: string, movementDays: 7 | 14 | 30) {
  const queryClient = useQueryClient();

  const invalidateAll = () => {
    ['risk-summary', 'risk-top', 'risk-emerging', 'risk-by-discipline', 'risk-clusters', 'risk-data-availability', 'risk-register', 'risk-discrepancies', 'risk-heatmap', 'risk-movement']
      .forEach((key) => queryClient.invalidateQueries({ queryKey: [key, projectId] }));
  };

  const summaryQuery = useQuery({ queryKey: riskKeys.summary(projectId), queryFn: () => getRiskSummary(projectId) });
  const topQuery = useQuery({ queryKey: riskKeys.top(projectId), queryFn: () => getTopRisks(projectId, 5) });
  const emergingQuery = useQuery({ queryKey: ['risk-emerging', projectId], queryFn: () => getEmergingRisks(projectId, 5) });
  const byDisciplineQuery = useQuery({ queryKey: ['risk-by-discipline', projectId], queryFn: () => getRiskByDiscipline(projectId) });
  const clustersQuery = useQuery({ queryKey: ['risk-clusters', projectId], queryFn: () => getRiskClusters(projectId) });
  const dataAvailabilityQuery = useQuery({ queryKey: ['risk-data-availability', projectId], queryFn: () => getRiskDataAvailability(projectId) });
  const registerQuery = useQuery({ queryKey: ['risk-register', projectId], queryFn: () => listRisks(projectId) });
  const discrepanciesQuery = useQuery({ queryKey: ['risk-discrepancies', projectId], queryFn: () => getMatrixDiscrepancies(projectId) });
  const heatmapQuery = useQuery({ queryKey: ['risk-heatmap', projectId], queryFn: () => getRiskHeatmap(projectId) });
  const movementQuery = useQuery({ queryKey: ['risk-movement', projectId, movementDays], queryFn: () => getRiskMovement(projectId, movementDays) });
  const membersQuery = useQuery({ queryKey: projectKeys.members(projectId), queryFn: () => getMembers(projectId) });
  const projectQuery = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId) });

  const summary = summaryQuery.data;
  const availability = dataAvailabilityQuery.data;
  const hasAnyData = availability && (
    availability.rfisAvailable + availability.issuesAvailable + availability.snagItemsAvailable + availability.qaInspectionsAvailable
    + availability.qaqcRecordsAvailable + availability.drawingsAvailable + availability.submittalsAvailable
  ) > 0;

  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const ownerNames = useMemo(() => ownerNameMap(members), [members]);

  const allRisks = useMemo(() => registerQuery.data ?? [], [registerQuery.data]);
  const openRisks = useMemo(() => allRisks.filter((r) => isOpenRiskStatus(r.status)), [allRisks]);
  const unassignedCount = useMemo(() => openRisks.filter((r) => !r.ownerId).length, [openRisks]);
  const mitigatedCount = useMemo(() => allRisks.filter((r) => r.status === 'RESOLVED' || r.status === 'CLOSED').length, [allRisks]);
  const mitigationRatePct = allRisks.length > 0 ? Math.round((mitigatedCount / allRisks.length) * 100) : null;

  const lastUpdated = allRisks.reduce<string | undefined>((latest, r) => (
    !latest || new Date(r.lastCalculatedAt) > new Date(latest) ? r.lastCalculatedAt : latest
  ), undefined);

  return {
    invalidateAll,
    summaryQuery, topQuery, emergingQuery, byDisciplineQuery, clustersQuery, dataAvailabilityQuery, registerQuery,
    discrepanciesQuery, heatmapQuery, movementQuery, membersQuery, projectQuery,
    summary, availability, hasAnyData,
    members, ownerNames, allRisks, openRisks, unassignedCount, mitigationRatePct, lastUpdated,
  };
}
