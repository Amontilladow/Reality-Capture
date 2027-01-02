import { lazy, Suspense } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { PageTabs } from '../../components/layout/PageTabs';
import { Listbox } from '../../components/ui/Listbox';
import { listProjects, getProject } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';
import { amnexApi, amnexKeys, type AmnexOptions } from '../../lib/api/amnex.api';
import { apiErrorMessage } from '../../lib/api/client';
import { AmnexTitle } from './brand';
import { Note } from './common';

const TABS = {
  overview: ['Command centre', 'Overview', lazy(() => import('./OverviewTab'))],
  hazards: ['Hazards', 'Hazards', lazy(() => import('./HazardsTab'))],
  assessments: ['Risk and JSA', 'Risk', lazy(() => import('./AssessmentsTab'))],
  inspections: ['Inspections', 'Inspect', lazy(() => import('./InspectionsTab'))],
  incidents: ['Incidents', 'Incidents', lazy(() => import('./IncidentsTab'))],
  actions: ['Actions', 'Actions', lazy(() => import('./ActionsTab'))],
  setup: ['Setup', 'Setup', lazy(() => import('./SetupTab'))],
} as const;

export default function AmnexPage() {
  const { projectId, tab = 'overview' } = useParams<{ projectId: string; tab?: string }>();
  const navigate = useNavigate();
  const project = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: !!projectId });
  const projects = useQuery({ queryKey: projectKeys.list(), queryFn: () => listProjects({ perPage: 50 }) });
  const options = useQuery({ queryKey: amnexKeys.options(projectId ?? ''), queryFn: () => amnexApi.get<AmnexOptions>(projectId!, '/options'), enabled: !!projectId });
  if (!projectId) return null;
  const path = (key: string, id = projectId) => `/projects/${id}/amnex${key === 'overview' ? '' : `/${key}`}`;
  if (!(tab in TABS)) return <Navigate to={path('overview')} replace />;
  const Body = TABS[tab as keyof typeof TABS][2];
  const list = projects.data?.data ?? [];
  return (
    <div className="amnex">
      <PageHeader
        tabs={<PageTabs label="AMNEX" tabs={Object.entries(TABS).map(([key, [name, short]]) => ({ to: path(key), label: name, short }))} />}
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'AMNEX', to: '/projects/amnex' }, { label: project.data?.name ?? 'Loading…' }]}
        title="AMNEX"
        brand={<AmnexTitle />}
        actions={list.length > 1 ? (
          <div className="w-56 max-w-full">
            <Listbox aria-label="Switch project" value={projectId} onChange={(e) => navigate(path(tab, e.target.value))}>
              {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
          </div>
        ) : undefined}
      />
      <div className="p-4 sm:p-6 space-y-4">
        {options.isError && <p role="alert" className="text-sm text-danger">{apiErrorMessage(options.error)}</p>}
        {options.isLoading && <Note>Loading…</Note>}
        {options.data && (
          <Suspense fallback={<Note>Loading…</Note>}>
            {/* Keyed by project: nothing typed or open on one project can show on another. */}
            <Body key={projectId} projectId={projectId} options={options.data} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
