import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Project } from '@engineeringos/types';
import { PageHeader } from '../layout/PageHeader';
import { FilterTabs } from '../layout/PageTabs';
import { Input } from '../ui/Field';
import { StatusBadge } from '../ui/Badge';
import { listProjects } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';

// The one way into a tool (owner, 2 Jan 2027): AMNEX, Reality Capture, NEXUS and FORMA open on the same screen, with
// the tool's banner, a search, and a card per project. The banners in public/lockups share one canvas and mark height.

export interface Figure { label: string; value: ReactNode; alert?: boolean }

export const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ');

function Card({ project, to, figures, note, onOpen }: { project: Project; to: string; figures: Figure[]; note?: string; onOpen?: () => void }) {
  const parties = [project.clientName && `Client: ${project.clientName}`, project.mainContractor && `Contractor: ${project.mainContractor}`].filter(Boolean);
  return (
    <Link to={to} onClick={onOpen} className="panel panel-interactive block overflow-hidden h-full">
      {project.coverImageUrl && <img src={project.coverImageUrl} alt="" loading="lazy" className="h-32 w-full object-cover" />}
      <span className="block p-4">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block text-sm font-semibold break-words">{project.name}</span>
            <span className="block text-xs text-ink-500">{[project.code, project.location].filter(Boolean).join(' · ')}</span>
          </span>
          {project.status && <StatusBadge tone={project.status === 'active' ? 'success' : 'neutral'} label={words(project.status)} />}
        </span>
        {parties.length > 0 && <span className="block text-xs text-ink-500 mt-2">{parties.join(' · ')}</span>}
        <span className="grid grid-cols-2 gap-2 mt-4">
          {figures.map(({ label, value, alert }) => (
            <span key={label} className="block">
              <span className="block text-xs text-ink-500">{label}</span>
              <span className={`block text-lg font-display font-bold tabular-nums break-words ${alert ? 'text-danger' : ''}`}>{value}</span>
            </span>
          ))}
        </span>
        {note && <span className="block text-xs text-danger mt-2">{note}</span>}
      </span>
    </Link>
  );
}

export function ProjectChooser({ tool, name, subtitle, banner, actions, children, to, figures, note, include, onOpen, failed = false, ready = true }: {
  /** The tool's name, for the breadcrumb and the browser tab. */
  tool: string;
  /** What the banner's artwork says, for screen readers. */
  name: string;
  subtitle: string;
  banner: string;
  actions?: ReactNode;
  /** Anything the tool adds under the list. */
  children?: ReactNode;
  to: (p: Project) => string;
  figures: (p: Project) => Figure[];
  note?: (p: Project) => string | undefined;
  /** Leaves out projects the tool offers this person nothing on. */
  include?: (p: Project) => boolean;
  onOpen?: (p: Project) => void;
  /** The tool's own figures failed to load, or have loaded. */
  failed?: boolean;
  ready?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'other'>('all');
  const query = useQuery({ queryKey: projectKeys.list(), queryFn: () => listProjects({ perPage: 50 }) });
  const projects = query.data?.data ?? [];
  const term = search.trim().toLowerCase();
  const shown = projects.filter((p) =>
    (!include || include(p))
    && (status === 'all' || (status === 'active') === (p.status === 'active'))
    && (!term || [p.name, p.code, p.clientName, p.mainContractor, p.location].some((v) => v?.toLowerCase().includes(term))));
  return (
    <>
      <PageHeader breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: tool }]} title={tool} subtitle={subtitle} actions={actions} />
      <div className="p-4 sm:p-6 space-y-6">
        <img src={banner} alt={name} width={1632} height={399} className="w-full max-w-2xl h-auto rounded-card" />
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-80"><Input label="Search projects" type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <FilterTabs label="Project status" value={status} onChange={setStatus} tabs={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'other', label: 'Other' }]} />
        </div>
        {(query.isError || failed) && <p role="alert" className="text-sm text-danger">Could not load projects. Try refreshing.</p>}
        {query.isSuccess && ready && shown.length === 0 && <p className="text-sm text-ink-500">{projects.length ? 'No project matches.' : 'You have no project yet.'}</p>}
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => <li key={p.id}><Card project={p} to={to(p)} figures={figures(p)} note={note?.(p)} onOpen={onOpen && (() => onOpen(p))} /></li>)}
        </ul>
        {children}
      </div>
    </>
  );
}
