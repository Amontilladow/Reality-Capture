import { isOutsideParty } from '@engineeringos/types';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { ProjectDoorCard } from '../../components/projects/ProjectDoorCard';
import { CreateProjectModal } from '../../components/projects/CreateProjectModal';
import { AppLink } from '../../components/ui/AppTile';
import { InstallAppButton } from '../../components/projects/InstallAppButton';
import { GetVyraButton } from '../../components/captures/GetVyraButton';
import { isAndroidDevice } from '../../lib/pwa-install';
import { SubscriptionBanner } from '../../components/billing/SubscriptionBanner';
import { CompanyExecutiveBriefing } from '../../components/overview/CompanyExecutiveBriefing';
import { StatTile } from '../../components/ui/StatTile';
import { LiveHero } from '../../components/live/LiveHero';
import { LiveActivityFeed } from '../../components/live/LiveActivityFeed';
import { listProjects } from '../../lib/api/projects.api';
import { getSubscription } from '../../lib/api/subscription.api';
import { useAuthStore } from '../../store/auth.store';
import { PlusIcon } from '../../components/ui/icons';
import { projectKeys } from '../../lib/query-keys';
import { usePlatformOwnerStatus } from '../../lib/hooks/use-platform-owner';

export default function ProjectList() {
  const [createOpen, setCreateOpen] = useState(false);
  // Only a super admin creates projects (the API enforces the same rule).
  const canCreateProject = useAuthStore((s) => s.user?.companyRole === 'super_admin');
  // NEXUS and VYRA are the main contractor's own tools.
  const outside = useAuthStore((s) => isOutsideParty(s.user?.companyRole));

  // The Reality Capture icon opens this same list (owner, 2 Jan 2027): pick or create a project, and entering it
  // goes straight to its Reality Capture page (which shows Site capture to whoever doesn't have it yet).
  const [searchParams] = useSearchParams();
  const realityMode = !outside && searchParams.get('open') === 'reality';

  const projectsQuery = useQuery({
    queryKey: projectKeys.list(),
    queryFn: () => listProjects({ perPage: 50 }),
  });

  // The plan and usage card is for the Platform Owner only (the API answers 404 to everyone else). Same
  // query key as the navigation's owner check, so this costs no extra request.
  const ownerQuery = usePlatformOwnerStatus();
  const isPlatformOwner = ownerQuery.data?.isOwner === true;
  const subscriptionQuery = useQuery({
    queryKey: ['subscription'],
    queryFn: getSubscription,
    enabled: isPlatformOwner,
    retry: false,
  });
  const showPlanCard = isPlatformOwner && !!subscriptionQuery.data;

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
        eyebrow={realityMode ? 'Projects' : 'Workspace'}
        title={realityMode ? 'Reality Capture' : 'Projects'}
        subtitle={realityMode ? 'Choose a project to start capturing, or create a new one.' : undefined}
        actions={
          canCreateProject || realityMode ? (
            <>
              {realityMode && <Link to="/projects" className="btn-secondary">Back to projects</Link>}
              {canCreateProject && (
                <button onClick={() => setCreateOpen(true)} className="btn-primary">
                  <PlusIcon /> New project
                </button>
              )}
            </>
          ) : undefined
        }
      />

      <div className={showPlanCard ? 'p-4 sm:p-6 grid grid-cols-1 xl:grid-cols-4 gap-6' : 'p-4 sm:p-6'}>
        <div className={showPlanCard ? 'xl:col-span-3' : undefined}>
          {/* Projects first (Moe, 24 Dec 2026): the doors into YBV, Dive and
              every other project come before any figure or activity, so the
              first thing on the page is where to go. */}
          {projectsQuery.isLoading && (
            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4 mb-6">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="shimmer panel h-44 md:h-56" />
              ))}
            </div>
          )}

          {/* The apps sit right above the doors (Moe, 26 Dec 2026), each as its own icon: NEXUS and FORMA open here
              instead of having menu rows; the M4OS one hides itself once installed. VYRA is offered here only on
              Android, elsewhere on the Captures page. FORMA is the platform owner's alone while it is tested. */}
          {!realityMode && (
            <div className="mb-6 flex gap-2 sm:flex-wrap sm:gap-6">
              <InstallAppButton />
              {isAndroidDevice() && <GetVyraButton />}
              {!outside && <AppLink icon="/reality-tile.png" name="REALITY" title="Reality Capture" to="/projects?open=reality" />}
              {!outside && <AppLink icon="/nexus-tile.png" name="NEXUS" to="/projects/nexus" />}
              {!outside && <AppLink icon="/amnex-tile.png" name="AMNEX" to="/projects/amnex" />}
              {isPlatformOwner && <AppLink icon="/forma-tile.png" name="FORMA" to="/projects/products/forma" />}
            </div>
          )}

          {projects.length > 0 && (
            <section aria-labelledby="your-projects" className="mb-8">
              <h2 id="your-projects" className="sr-only">Your projects</h2>
              <div className="enter-stagger grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
                {projects.map((p) => (
                  <ProjectDoorCard key={p.id} project={p} canSetPhoto={canCreateProject} section={realityMode ? 'reality' : undefined} />
                ))}
              </div>
            </section>
          )}

          {/* Live layer (24 Dec 2026): the hero band with the KPI tiles,
              then the briefing beside the Live activity feed. */}
          {!outside && !realityMode && projectsQuery.isSuccess && projects.length > 0 && (
            <LiveHero eyebrow="Workspace live" subtitle={`${kpis.active} active project${kpis.active === 1 ? '' : 's'} · ${kpis.openIssues} open issue${kpis.openIssues === 1 ? '' : 's'} · ${kpis.captures} capture${kpis.captures === 1 ? '' : 's'}`}>
              <div className="enter-stagger stat-grid">
                <StatTile size="lg" label="Projects" value={kpis.total} />
                <StatTile size="lg" label="Active" value={kpis.active} />
                <StatTile size="lg" label="Open issues" value={kpis.openIssues} tone={kpis.openIssues > 0 ? 'danger' : undefined} />
                <StatTile size="lg" label="Captures" value={kpis.captures} />
              </div>
            </LiveHero>
          )}

          {!outside && !realityMode && projectsQuery.isSuccess && projects.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-6 items-start">
              <div className="xl:col-span-2 min-w-0 [&>*]:mb-0"><CompanyExecutiveBriefing /></div>
              <LiveActivityFeed className="min-w-0" />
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

        </div>

        {showPlanCard && subscriptionQuery.data && (
          <div className="xl:col-span-1">
            <SubscriptionBanner subscription={subscriptionQuery.data} />
          </div>
        )}
      </div>

      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}

