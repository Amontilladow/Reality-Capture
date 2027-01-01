import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { PageTabs } from '../../components/layout/PageTabs';
import { DashCanvas } from '../../components/dash/Dash';
import { getProject } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';
import { Blank, NexusLogo, useNexusBrand } from './brand';

const TABS = {
  overview: ['Overview', lazy(() => import('./OverviewTab'))],
  planning: ['Planning', lazy(() => import('./PlanningTab'))],
  bim: ['BIM and 4D', lazy(() => import('./BimTab'))],
  quantities: ['Quantities', lazy(() => import('./QsTab'))],
  cost: ['Cost', lazy(() => import('./CostTab'))],
} as const;

export default function NexusPage() {
  const { projectId, tab = 'overview' } = useParams<{ projectId: string; tab?: string }>();
  const project = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: !!projectId });
  const branded = useNexusBrand();
  if (!projectId) return null;
  if (!(tab in TABS)) return <Navigate to={`/projects/${projectId}/nexus`} replace />;
  const [label, Body] = TABS[tab as keyof typeof TABS];
  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Nexus" tabs={Object.entries(TABS).map(([key, [name]]) => ({ to: `/projects/${projectId}/nexus${key === 'overview' ? '' : `/${key}`}`, label: name }))} />}
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: project.data?.name ?? 'Loading…', to: `/projects/${projectId}` }, { label: `Nexus · ${label}` }]}
        title="Nexus"
        brand={<NexusLogo />}
        subtitle="Planning | BIM | Quantities | Cost"
      />
      <DashCanvas>
        <Suspense fallback={<Blank>Loading…</Blank>}>{branded && <Body projectId={projectId} />}</Suspense>
      </DashCanvas>
    </>
  );
}
