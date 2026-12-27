import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMyActivitySummary, getMyProductivityScore, getWorkforcePrivacySettings, attributeActivity,
  getMyTeam, listWorkforceDevices,
} from '../../lib/api/workforce.api';
import { listProjects } from '../../lib/api/projects.api';
import { deviceState } from './device-state';
import { safeNumber } from './workforce-format';
import { projectKeys, workforceKeys } from '../../lib/query-keys';

// Everything the Workforce page's Activity tab reads: the team picker, the
// shared 7-day range, the summary and score for whoever is selected, the
// privacy note, the enrolled-PC count and manual project attribution. It is
// called by the page itself (not the tab) so the queries and the selected
// person keep running and stay put while another tab is open.
export function useWorkforceActivity(isCompanyAdmin: boolean) {
  const queryClient = useQueryClient();

  const [attributingId, setAttributingId] = useState<string | null>(null);
  // null = viewing your own activity. Set to a team member's userId to
  // view theirs instead; the backend enforces who's actually allowed to
  // see whom (self, weight-based leadership, or reporting-chain
  // visibility); this is just which one the page currently displays.
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const isSelf = selectedUserId === null;

  // Computed once (lazy initializer, not on every render) so both queries
  // below request the exact same window; getMyActivitySummary() and
  // getMyProductivityScore() otherwise default to two different ranges
  // (trailing 7 days vs. ISO week-to-date) while sharing one "Last 7 days"
  // heading. Passing this explicit range to both keeps "Tracked time" and
  // "Productivity score"/"Utilization"/"Engineering share"
  // describing the same period.
  const [{ from, to }] = useState(() => {
    const toDate = new Date();
    const fromDate = new Date(toDate.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { from: fromDate.toISOString(), to: toDate.toISOString() };
  });

  const teamQuery = useQuery({ queryKey: workforceKeys.team(), queryFn: getMyTeam });
  const selectedMember = teamQuery.data?.find((m) => m.userId === selectedUserId);

  const summaryQuery = useQuery({
    queryKey: workforceKeys.activities(selectedUserId ?? 'me', from, to),
    queryFn: () => getMyActivitySummary({ from, to }, selectedUserId ?? undefined),
  });
  const productivityQuery = useQuery({
    queryKey: workforceKeys.productivity(selectedUserId ?? 'me', from, to),
    queryFn: () => getMyProductivityScore({ from, to }, selectedUserId ?? undefined),
  });
  const privacyQuery = useQuery({ queryKey: workforceKeys.privacySettings(), queryFn: getWorkforcePrivacySettings });
  const devicesQuery = useQuery({ queryKey: workforceKeys.devices(), queryFn: listWorkforceDevices, enabled: isCompanyAdmin });
  const enrolledPcs = (devicesQuery.data ?? []).filter((d) => deviceState(d) !== 'removed').length;
  const projectsQuery = useQuery({ queryKey: projectKeys.listFor('all'), queryFn: () => listProjects({ perPage: 100 }) });

  const attributeMutation = useMutation({
    mutationFn: ({ activityId, projectId }: { activityId: string; projectId: string }) => attributeActivity(activityId, projectId),
    onSuccess: () => {
      setAttributingId(null);
      queryClient.invalidateQueries({ queryKey: workforceKeys.activities('me') });
    },
  });

  const summary = summaryQuery.data;
  const score = productivityQuery.data;
  const factors = score?.factors;
  const scoreValue = score ? safeNumber(score.score) : undefined;

  // Manual project attribution only ever applies to your own activity
  // (POST /workforce/activities/:activityId/attribute is caller-scoped
  // server-side): never shown while viewing a team member's data.
  const unattributed = isSelf ? (summary?.activities ?? []).filter((a) => !a.projectId).slice(0, 20) : [];

  return {
    from, to,
    selectedUserId, setSelectedUserId, isSelf, selectedMember,
    teamQuery, summaryQuery, productivityQuery, privacyQuery, devicesQuery, projectsQuery,
    enrolledPcs,
    summary, score, factors, scoreValue,
    unattributed, attributingId, setAttributingId, attributeMutation,
  };
}

export type WorkforceActivity = ReturnType<typeof useWorkforceActivity>;
