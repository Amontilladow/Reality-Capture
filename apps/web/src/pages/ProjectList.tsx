import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { ProjectCard } from '../components/ProjectCard';
import { CreateProjectModal } from '../components/CreateProjectModal';
import { SubscriptionBanner } from '../components/SubscriptionBanner';
import { CompanyExecutiveBriefing } from '../components/CompanyExecutiveBriefing';
import { StatTile } from '../components/ui/StatTile';
import { listProjects } from '../lib/projects.api';
import { getSubscription } from '../lib/subscription.api';
import { useAuthStore } from '../store/auth.store';

export default function ProjectList() {
  const [createOpen, setCreateOpen] = useState(false);
  // Only a super admin creates projects (the API enforces the same rule).
  const canCreateProject = useAuthStore((s) => s.user?.companyRole === 'super_admin');

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => listProjects({ perPage: 50 }),
  });

  const subscriptionQuery = useQuery({
    queryKey: ['subscription'],
    queryFn: getSubscription,
  });

  const projects = projectsQuery.data?.data ?? [];

  // Every KPI below is a sum over fields listProjects() already returns per
  // project (openIssueCount/captureCount/memberCount): no new endpoint,
  // no per-project fan-out queries. memberCount double-counts anyone on
  // multiple projects, so this reads "Project Memberships," not "People,"
  // to not imply a unique headcount the data doesn't actually give us.
  const kpis = {
    total: projects.length,
    active: projects.filter((p) => p.status === 'active').length,
    // Number(): the API serializes these counts from Postgres bigint as
    // strings, so a bare `+` concatenated them ("0" + "8" -> "08").
    openIssues: projects.reduce((sum, p) => sum + Number(p.openIssueCount ?? 0), 0),
    captures: projects.reduce((sum, p) => sum + Number(p.captureCount ?? 0), 0),
  };

  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Projects"
        actions={
          canCreateProject ? (
            <button onClick={() => setCreateOpen(true)} className="btn-primary">
              <PlusIcon /> New project
            </button>
          ) : undefined
        }
      />

      <div className="p-6 grid grid-cols-1 xl:grid-cols-4 gap-6">
        <div className="xl:col-span-3">
          {projectsQuery.isSuccess && projects.length > 0 && <CompanyExecutiveBriefing />}

          {projectsQuery.isSuccess && projects.length > 0 && (
            <div className="enter-stagger grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
              <StatTile size="lg" label="Projects" value={kpis.total} />
              <StatTile size="lg" label="Active" value={kpis.active} />
              <StatTile size="lg" label="Open issues" value={kpis.openIssues} tone={kpis.openIssues > 0 ? 'danger' : undefined} />
              <StatTile size="lg" label="Captures" value={kpis.captures} />
            </div>
          )}

          {projectsQuery.isLoading && (
            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="panel h-40 animate-pulse bg-base-700/40" />
              ))}
            </div>
          )}

          {projectsQuery.isError && (
            <div className="panel p-6 text-sm text-danger">Couldn't load projects. Try refreshing.</div>
          )}

          {projectsQuery.isSuccess && projects.length === 0 && (
            <div className="tick-frame panel p-12 text-center">
              <div className="text-sm font-medium mb-2">No projects yet</div>
              <p className="text-sm text-ink-500 mb-6">
                {canCreateProject
                  ? 'Create your first project to start registering reality captures against a building hierarchy.'
                  : 'You have not been added to a project yet. Ask a super admin to add you.'}
              </p>
              {canCreateProject && (
                <button onClick={() => setCreateOpen(true)} className="btn-primary mx-auto">
                  <PlusIcon /> New project
                </button>
              )}
            </div>
          )}

          {projects.length > 0 && (
            <div className="enter-stagger grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
              {projects.map((p) => (
                <ProjectCard key={p.id} project={p} />
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-1">
          {subscriptionQuery.data && <SubscriptionBanner subscription={subscriptionQuery.data} />}
        </div>
      </div>

      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}

function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}
