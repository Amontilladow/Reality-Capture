import { useQuery } from '@tanstack/react-query';
import { ProjectChooser } from '../../components/projects/ProjectChooser';
import { amnexApi, amnexKeys } from '../../lib/api/amnex.api';

/** AMNEX opens on a project: choose it here. The list is the platform's own project register. */
export default function AmnexChooser() {
  const summaries = useQuery({ queryKey: amnexKeys.summaries, queryFn: amnexApi.summaries });
  // A project AMNEX gives this person nothing on is not offered.
  const allowed = summaries.data ? new Map(summaries.data.map((s) => [s.projectId, s])) : null;
  return (
    <div className="amnex">
      <ProjectChooser
        tool="AMNEX"
        name="AMNEX by M4OS"
        subtitle="Safety · Compliance · Wellbeing"
        banner="/amnex-lockup.webp"
        to={(p) => `/projects/${p.id}/amnex`}
        include={(p) => !allowed || allowed.has(p.id)}
        failed={summaries.isError}
        ready={summaries.isSuccess}
        figures={(p) => {
          const s = allowed?.get(p.id);
          return [
            { label: 'Open incidents', value: s?.openIncidents ?? '—', alert: !!s?.openIncidents },
            { label: 'High-risk observations', value: s?.highRiskObservations ?? '—', alert: !!s?.highRiskObservations },
            { label: 'Open actions', value: s?.openActions ?? '—', alert: !!s?.overdueActions },
            { label: 'Active permits', value: 'Not yet' },
          ];
        }}
        note={(p) => {
          const overdue = allowed?.get(p.id)?.overdueActions;
          return overdue ? `${overdue} overdue` : undefined;
        }}
      />
    </div>
  );
}
