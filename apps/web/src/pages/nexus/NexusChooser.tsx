import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { listProjects } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';
import { NexusTitle, useNexusIcons } from './brand';

/** NEXUS opens on a project: choose it here. */
export default function NexusChooser() {
  useNexusIcons();
  const query = useQuery({ queryKey: projectKeys.list(), queryFn: () => listProjects({ perPage: 50 }) });
  const projects = query.data?.data ?? [];
  return (
    <div>
      <PageHeader breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'NEXUS' }]} title="NEXUS" brand={<NexusTitle />} subtitle="Planning, BIM, quantities and cost" />
      <div className="p-4 sm:p-6">
        <h2 className="text-sm font-semibold mb-4">Choose a project</h2>
        {query.isError && <p role="alert" className="text-sm text-danger">Could not load projects. Try refreshing.</p>}
        {query.isSuccess && projects.length === 0 && <p className="text-sm text-ink-500">You have no project yet.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link to={`/projects/${p.id}/nexus`} className="panel panel-interactive block p-4">
                <span className="block text-sm font-semibold">{p.name}</span>
                <span className="block text-xs text-ink-500">{p.code}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
