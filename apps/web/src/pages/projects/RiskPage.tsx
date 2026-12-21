import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { RiskIntelligenceSection } from '../../components/risk/RiskIntelligenceSection';
import { DashCanvas } from '../../components/dash/Dash';
import { getProject } from '../../lib/api/projects.api';
import { PageTabs, reportTabs } from '../../components/layout/PageTabs';
import { projectKeys } from '../../lib/query-keys';

export default function RiskPage() {
  const { projectId } = useParams<{ projectId: string }>();

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  if (!projectId) return null;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reports" tabs={reportTabs(projectId ?? '')} />}
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: projectQuery.data?.name ?? 'Loading…', to: `/projects/${projectId}` }, { label: 'Risk intelligence' }]}
        title="Risk intelligence"
        subtitle="Project risk exposure, mitigation progress and management actions."
      />
      <DashCanvas>
        <RiskIntelligenceSection projectId={projectId} />
      </DashCanvas>
    </>
  );
}
