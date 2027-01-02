import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Project } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { FilterTabs } from '../../components/layout/PageTabs';
import { Input } from '../../components/ui/Field';
import { StatusBadge } from '../../components/ui/Badge';
import { listProjects } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';
import { amnexApi, amnexKeys, type AmnexProjectSummary } from '../../lib/api/amnex.api';
import { AmnexHero } from './brand';
import { words } from './common';

function Card({ project, summary }: { project: Project; summary?: AmnexProjectSummary }) {
  const figures: [string, number | string, boolean][] = [
    ['Open incidents', summary?.openIncidents ?? '—', !!summary?.openIncidents],
    ['High-risk observations', summary?.highRiskObservations ?? '—', !!summary?.highRiskObservations],
    ['Open actions', summary?.openActions ?? '—', !!summary?.overdueActions],
    ['Active permits', 'Not yet', false],
  ];
  const parties = [project.clientName && `Client: ${project.clientName}`, project.mainContractor && `Contractor: ${project.mainContractor}`].filter(Boolean);
  return (
    <Link to={`/projects/${project.id}/amnex`} className="panel panel-interactive block overflow-hidden h-full">
      {project.coverImageUrl && <img src={project.coverImageUrl} alt="" loading="lazy" className="h-32 w-full object-cover" />}
      <span className="block p-4">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block text-sm font-semibold break-words">{project.name}</span>
            <span className="block text-xs text-ink-500">{[project.code, project.location].filter(Boolean).join(' · ')}</span>
          </span>
          <StatusBadge tone={project.status === 'active' ? 'success' : 'neutral'} label={words(project.status)} />
        </span>
        {parties.length > 0 && <span className="block text-xs text-ink-500 mt-2">{parties.join(' · ')}</span>}
        <span className="grid grid-cols-2 gap-2 mt-4">
          {figures.map(([label, value, alert]) => (
            <span key={label} className="block">
              <span className="block text-xs text-ink-500">{label}</span>
              <span className={`block text-lg font-display font-bold tabular-nums ${alert ? 'text-danger' : ''}`}>{value}</span>
            </span>
          ))}
        </span>
        {!!summary?.overdueActions && <span className="block text-xs text-danger mt-2">{summary.overdueActions} overdue</span>}
      </span>
    </Link>
  );
}

/** AMNEX opens on a project: choose it here. The list is the platform's own project register. */
export default function AmnexChooser() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'other'>('all');
  const query = useQuery({ queryKey: projectKeys.list(), queryFn: () => listProjects({ perPage: 50 }) });
  const summaries = useQuery({ queryKey: amnexKeys.summaries, queryFn: amnexApi.summaries });
  const projects = query.data?.data ?? [];
  // A project AMNEX gives this person nothing on is not offered.
  const allowed = summaries.data ? new Map(summaries.data.map((s) => [s.projectId, s])) : null;
  const term = search.trim().toLowerCase();
  const shown = projects.filter((p) =>
    (!allowed || allowed.has(p.id))
    && (status === 'all' || (status === 'active') === (p.status === 'active'))
    && (!term || [p.name, p.code, p.clientName, p.mainContractor, p.location].some((v) => v?.toLowerCase().includes(term))));
  return (
    <div className="amnex">
      <PageHeader breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'AMNEX' }]} title="AMNEX" subtitle="Safety · Compliance · Wellbeing" />
      <div className="p-4 sm:p-6 space-y-6">
        <AmnexHero />
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-80"><Input label="Search projects" type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <FilterTabs label="Project status" value={status} onChange={setStatus} tabs={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'other', label: 'Other' }]} />
        </div>
        {(query.isError || summaries.isError) && <p role="alert" className="text-sm text-danger">Could not load projects. Try refreshing.</p>}
        {query.isSuccess && summaries.isSuccess && shown.length === 0 && <p className="text-sm text-ink-500">No project matches.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => <li key={p.id}><Card project={p} summary={allowed?.get(p.id)} /></li>)}
        </ul>
      </div>
    </div>
  );
}
