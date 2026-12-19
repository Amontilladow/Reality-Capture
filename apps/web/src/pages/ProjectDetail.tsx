import { useRef, useState } from 'react';
import { useParams, Link, Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectPhase } from '@engineeringos/types';
import { PROJECT_PHASE_LABELS } from '@engineeringos/types';
import { PageHeader } from '../components/layout/PageHeader';
import { Menu } from '../components/ui/Menu';
import { Collapsible } from '../components/ui/Collapsible';
import { HierarchyTree } from '../components/HierarchyTree';
import { AddHierarchyNodeModal } from '../components/AddHierarchyNodeModal';
import { CaptureGrid } from '../components/CaptureGrid';
import { EditProjectModal } from '../components/EditProjectModal';
import { ManageMembersModal } from '../components/ManageMembersModal';
import { EmailComposerModal } from '../components/EmailComposerModal';
import { RecentActivityList, BimProcessing } from '../components/ProjectDashboard';
import { BriefingBanner, RiskIndexCard } from '../components/ExecutiveBriefing';
import { WelcomePanel } from '../components/command-center/WelcomePanel';
import { StickyNotes } from '../components/command-center/StickyNotes';
import { TodaysPriorities } from '../components/command-center/TodaysPriorities';
import { KpiSnapshot } from '../components/command-center/KpiSnapshot';
import { AttentionCenter, type AttentionFilter } from '../components/command-center/AttentionCenter';
import { MyWorkspacePanel } from '../components/command-center/MyWorkspacePanel';
import { QuickActions } from '../components/command-center/QuickActions';
import { PerspectiveSwitch } from '../components/command-center/PerspectiveSwitch';
import { TaskFormModal } from '../components/workspace/TaskFormModal';
import { usePreferences } from '../components/command-center/hooks';
import { getCommandCenter } from '../lib/workspace.api';
import { openGlobalSearch } from '../lib/global-search';
import { useProjectBriefing } from '../components/overview/useProjectBriefing';
import { useRecentActivity, bimSummary } from '../components/overview/overview-data';
import { getProject, getHierarchy, getMembers, updateBuilding, deleteBuilding } from '../lib/projects.api';
import { getIssueSummary } from '../lib/issues.api';
import { listCaptures } from '../lib/captures.api';
import { useAuthStore } from '../store/auth.store';
import { canDeleteBuildingByRole } from '@engineeringos/types';

type NodeModalState = { kind: 'building' } | { kind: 'level'; buildingId: string } | { kind: 'location'; buildingId: string; levelId: string } | null;

function hierarchySummary(buildings: { levels?: unknown[] }[]): string {
  const levels = buildings.reduce((n, b) => n + (b.levels?.length ?? 0), 0);
  return `${buildings.length} ${buildings.length === 1 ? 'building' : 'buildings'} · ${levels} ${levels === 1 ? 'level' : 'levels'}`;
}

export default function ProjectDetail() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const [selectedLocation, setSelectedLocation] = useState<{ id: string; name: string } | null>(null);
  const [nodeModal, setNodeModal] = useState<NodeModalState>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [composeEmailOpen, setComposeEmailOpen] = useState(false);
  const [taskModal, setTaskModal] = useState<{ kind: 'task' | 'reminder' } | null>(null);
  const [attentionFilter, setAttentionFilter] = useState<AttentionFilter>('all');
  const attentionRef = useRef<HTMLElement>(null);
  const { perspective, hour12, update: updatePrefs } = usePreferences();
  const showAttention = (f: 'all' | 'overdue') => {
    setAttentionFilter(f);
    attentionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  // Same ['members', projectId] query AppShell/ProjectContextPanel already
  // run; shares their cache entry. This Overview page pulls from several
  // modules (hierarchy, captures) a 'subcontractor' project member has no
  // access to (SubcontractorRfiAccessGuard): they land here the same way
  // anyone does (clicking a project card), so this redirects them straight
  // to the one page they actually have, rather than showing an Overview
  // that's mostly 403s. AppShell's own nav never links here for them.
  const membersQuery = useQuery({
    queryKey: ['members', projectId],
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });
  const isSubcontractor = (membersQuery.data ?? []).some((m) => m.userId === currentUser?.id && m.role === 'subcontractor');
  const myProjectRole = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id)?.role;

  // The Overview reads conclusion-first: a banner, four key numbers, what
  // needs attention and the risk index; everything else (activity, BIM,
  // buildings and captures, project details) sits in collapsible sections.
  const overviewEnabled = Boolean(projectId) && membersQuery.isSuccess && !isSubcontractor;
  const brief = useProjectBriefing(projectId!, overviewEnabled);
  const activity = useRecentActivity(projectId!, overviewEnabled);
  // KPI snapshot + attention center: one server-side aggregation.
  const cc = useQuery({
    queryKey: ['command-center', projectId],
    queryFn: () => getCommandCenter(projectId!),
    enabled: overviewEnabled,
  });
  const issueSummaryQuery = useQuery({
    queryKey: ['issue-summary', projectId],
    queryFn: () => getIssueSummary(projectId!),
    enabled: overviewEnabled,
  });

  const buildingPhaseMutation = useMutation({
    mutationFn: ({ buildingId, phase }: { buildingId: string; phase: ProjectPhase | '' }) =>
      updateBuilding(projectId!, buildingId, { phase: phase || undefined }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['hierarchy', projectId] }),
  });

  const [buildingDeleteError, setBuildingDeleteError] = useState<string | null>(null);
  const canDeleteBuilding = Boolean(currentUser) && (canDeleteBuildingByRole(currentUser!.companyRole as never) || myProjectRole === 'project_lead');
  const deleteBuildingMutation = useMutation({
    mutationFn: (buildingId: string) => deleteBuilding(projectId!, buildingId),
    onSuccess: () => { setBuildingDeleteError(null); queryClient.invalidateQueries({ queryKey: ['hierarchy', projectId] }); },
    onError: (e: unknown) => setBuildingDeleteError(e instanceof Error ? e.message : 'The building could not be deleted.'),
  });

  const hierarchyQuery = useQuery({
    queryKey: ['hierarchy', projectId],
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId) && !isSubcontractor,
  });

  const capturesQuery = useQuery({
    queryKey: ['captures', projectId, selectedLocation?.id],
    queryFn: () => listCaptures(projectId!, { locationId: selectedLocation?.id, perPage: 24 }),
    // Only fetch once something is actually selected; there is no
    // "browse everything" view here by design; an unfiltered fetch would
    // just be every capture in the project dumped on screen at once.
    enabled: Boolean(projectId) && Boolean(selectedLocation) && !isSubcontractor,
  });

  const allLocations = (hierarchyQuery.data ?? []).flatMap((b) =>
    (b.levels ?? []).flatMap((l) => l.locations ?? []),
  );

  // The tree only passes id/name on click; the note itself lives on the
  // full location record already loaded as part of the hierarchy.
  const selectedLocationDetail = selectedLocation
    ? allLocations.find((l) => l.id === selectedLocation.id)
    : undefined;

  if (!projectId) return null;
  if (membersQuery.isLoading) return null;
  if (isSubcontractor) return <Navigate to={`/projects/${projectId}/rfis`} replace />;

  const project = projectQuery.data;
  const subtitle = project
    ? [STATUS_LABELS[project.status] ?? project.status, project.phase && PROJECT_PHASE_LABELS[project.phase], project.code, [project.city, project.country].filter(Boolean).join(', ')]
        .filter(Boolean)
        .join(' · ')
    : undefined;
  const updatedAt = cc.data?.project.lastUpdatedAt;
  const headerSubtitle = [subtitle, updatedAt && `Updated ${new Date(updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`]
    .filter(Boolean).join(' · ') || undefined;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: project?.name ?? 'Loading…' }]}
        title={project?.name ?? 'Loading…'}
        subtitle={headerSubtitle}
        actions={
          <>
            <button type="button" onClick={openGlobalSearch} className="btn-secondary" aria-label="Search everything (Ctrl+K)">
              <SearchIcon /> <span className="hidden sm:inline">Search</span>
              <kbd className="hidden lg:inline text-xs text-ink-500 font-sans">Ctrl K</kbd>
            </button>
            <button type="button" onClick={() => setMembersOpen(true)} className="btn-secondary" aria-label="Project team and roles">
              <TeamIcon /> <span className="hidden sm:inline">Team</span>
              {membersQuery.data && <span className="text-xs text-ink-500 tabular-nums" aria-label={`${membersQuery.data.length} members`}>{membersQuery.data.length}</span>}
            </button>
            <Menu
              label="More project actions"
              buttonContent={<><span className="hidden sm:inline">More</span> <ChevronDownIcon /></>}
              sections={[
                {
                  items: [
                    { label: 'Edit project', icon: <EditIcon />, onSelect: () => setEditOpen(true) },
                    { label: 'Email project team', icon: <MailIcon />, onSelect: () => setComposeEmailOpen(true) },
                  ],
                },
              ]}
            />
            <Link to={`/projects/${projectId}/issues?new=1`} className="btn-primary">
              <PlusIcon /> New issue
            </Link>
          </>
        }
      />

      <div className="p-4 sm:p-6 space-y-6">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
          <QuickActions
            projectId={projectId}
            projectRole={myProjectRole}
            onNewTask={() => setTaskModal({ kind: 'task' })}
            onNewReminder={() => setTaskModal({ kind: 'reminder' })}
          />
          <PerspectiveSwitch value={perspective} onChange={(p) => updatePrefs({ perspective: p })} />
        </div>

        {/* Same sections for everyone; the perspective only changes their
            order and emphasis. What anyone can see is decided by the API. */}
        {perspective === 'engineer' ? (
          <>
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
              <div className="xl:col-span-3"><TodaysPriorities projectId={projectId} hour12={hour12} /></div>
              <div className="xl:col-span-2"><MyWorkspacePanel projectId={projectId} hour12={hour12} /></div>
            </div>
            <AttentionCenter ref={attentionRef} projectId={projectId} data={cc.data} isLoading={cc.isLoading} isError={cc.isError} filter={attentionFilter} onFilter={setAttentionFilter} />
            <KpiSnapshot projectId={projectId} data={cc.data} isLoading={cc.isLoading} isError={cc.isError} onShowAttention={showAttention} />
          </>
        ) : (
          <>
            <BriefingBanner brief={brief} />
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
              <div className="xl:col-span-2">
                <AttentionCenter ref={attentionRef} projectId={projectId} data={cc.data} isLoading={cc.isLoading} isError={cc.isError} filter={attentionFilter} onFilter={setAttentionFilter} />
              </div>
              <RiskIndexCard projectId={projectId} brief={brief} closedThisWeek={issueSummaryQuery.data?.closedThisWeek} />
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
              <div className="xl:col-span-3"><TodaysPriorities projectId={projectId} hour12={hour12} /></div>
              <div className="xl:col-span-2"><MyWorkspacePanel projectId={projectId} hour12={hour12} /></div>
            </div>
            <KpiSnapshot projectId={projectId} data={cc.data} isLoading={cc.isLoading} isError={cc.isError} onShowAttention={showAttention} />
          </>
        )}

        {/* The greeting, clock, calendar and notes come after the work that
            needs action (user test 19 Dec 2026: Attention center and Today's
            priorities first, the clock and calendar lower). */}
        <WelcomePanel
          projectId={projectId}
          subtitle={perspective === 'management' ? `Here's where ${project?.name ?? 'the project'} stands today.` : "Here's your engineering overview for today."}
          onAddTask={() => setTaskModal({ kind: 'task' })}
        />

        <StickyNotes />

        <div className="space-y-4">
          <h2 className="text-eyebrow font-medium uppercase text-ink-500">More about this project</h2>
          <Collapsible title="Recent activity" count={activity.entries.length || undefined} summary="Who changed what, latest first" defaultOpen>
            <RecentActivityList activity={activity} projectId={projectId} />
          </Collapsible>
          {perspective === 'engineer' && (
            <Collapsible title="Project health" summary={brief.conclusion || undefined}>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <BriefingBanner brief={brief} />
                <RiskIndexCard projectId={projectId} brief={brief} closedThisWeek={issueSummaryQuery.data?.closedThisWeek} />
              </div>
            </Collapsible>
          )}
          <Collapsible title="BIM models" count={brief.bimModels?.length} summary={bimSummary(brief)}>
            <BimProcessing projectId={projectId} brief={brief} />
          </Collapsible>
          <Collapsible
            title="Buildings & captures"
            summary={hierarchyQuery.data ? `${hierarchySummary(hierarchyQuery.data)} · pick a location to see its captures` : undefined}
          >
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
              <div className="lg:col-span-1">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-xs text-ink-500 font-medium">Hierarchy</h3>
                  <button
                    onClick={() => setNodeModal({ kind: 'building' })}
                    className="w-8 h-8 -mr-2 flex items-center justify-center rounded text-ink-500 hover:text-blueprint hover:bg-base-700"
                    title="Add building"
                    aria-label="Add building"
                  >
                    <PlusIcon />
                  </button>
                </div>
                {hierarchyQuery.isLoading && <div className="text-sm text-ink-500 py-4">Loading…</div>}
                {buildingDeleteError && <div role="alert" className="text-xs text-red-400 pb-2">{buildingDeleteError}</div>}
                {hierarchyQuery.data && (
                  <HierarchyTree
                    buildings={hierarchyQuery.data}
                    selectedLocationId={selectedLocation?.id}
                    onSelectLocation={(id, name) => setSelectedLocation({ id, name })}
                    onAddLevel={(buildingId) => setNodeModal({ kind: 'level', buildingId })}
                    onAddLocation={(buildingId, levelId) => setNodeModal({ kind: 'location', buildingId, levelId })}
                    onSetBuildingPhase={(buildingId, phase) => buildingPhaseMutation.mutate({ buildingId, phase })}
                    buildingPhaseSaving={buildingPhaseMutation.isPending}
                    onDeleteBuilding={canDeleteBuilding ? (id, name) => {
                      if (window.confirm(`Delete building "${name}"? This cannot be undone. It is refused if captures, issues or drawings still use it.`)) deleteBuildingMutation.mutate(id);
                    } : undefined}
                  />
                )}
              </div>

              <div className="lg:col-span-3 space-y-4">
                {selectedLocation ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Captures: {selectedLocation.name}</h3>
                      <div className="flex items-center gap-4">
                        <Link to={`/projects/${projectId}/viewer/${selectedLocation.id}`} className="text-xs text-blueprint hover:text-blueprint-hover">
                          Open 360° viewer
                        </Link>
                        <button onClick={() => setSelectedLocation(null)} className="text-xs text-ink-500 hover:text-ink-100">
                          Clear filter
                        </button>
                      </div>
                    </div>

                    {selectedLocationDetail?.description && (
                      <div className="rounded-lg border border-ink-100/10 p-4 text-sm text-ink-100">
                        <div className="text-xs text-ink-500 mb-2 font-medium">Note</div>
                        {selectedLocationDetail.description}
                      </div>
                    )}

                    {capturesQuery.isLoading && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                        {Array.from({ length: 8 }).map((_, i) => (
                          <div key={i} className="aspect-video panel animate-pulse bg-base-700/40" />
                        ))}
                      </div>
                    )}
                    {capturesQuery.data && <CaptureGrid projectId={projectId} captures={capturesQuery.data.data} />}
                  </>
                ) : (
                  <div className="hidden lg:block rounded-lg border border-dashed border-ink-100/10 p-12 text-center text-sm text-ink-500">
                    Select a location on the left to see what's there.
                  </div>
                )}
              </div>
            </div>
          </Collapsible>
          {project && (
            <Collapsible title="Project details" summary={subtitle}>
              <ProjectDetailsPanel project={project} />
            </Collapsible>
          )}
        </div>
      </div>

      {nodeModal && (
        <AddHierarchyNodeModal
          open
          onClose={() => setNodeModal(null)}
          kind={nodeModal.kind}
          projectId={projectId}
          buildingId={'buildingId' in nodeModal ? nodeModal.buildingId : undefined}
          levelId={'levelId' in nodeModal ? nodeModal.levelId : undefined}
        />
      )}

      <TaskFormModal open={Boolean(taskModal)} onClose={() => setTaskModal(null)} defaults={{ kind: taskModal?.kind ?? 'task', projectId }} />

      <EditProjectModal open={editOpen} onClose={() => setEditOpen(false)} project={projectQuery.data} />

      {projectId && (
        <>
          <ManageMembersModal open={membersOpen} onClose={() => setMembersOpen(false)} projectId={projectId} />
          <EmailComposerModal open={composeEmailOpen} onClose={() => setComposeEmailOpen(false)} projectId={projectId} />
        </>
      )}
    </>
  );
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  archived: 'Archived',
};

function ProjectDetailsPanel({ project }: { project: Project }) {
  const location = [project.location, project.city, project.country].filter(Boolean).join(', ');
  const fields: { label: string; value: string }[] = [
    { label: 'Status', value: STATUS_LABELS[project.status] ?? project.status },
  ];
  if (project.phase) fields.push({ label: 'Phase', value: PROJECT_PHASE_LABELS[project.phase] });
  if (location) fields.push({ label: 'Location', value: location });
  if (project.code) fields.push({ label: 'Code', value: project.code });
  if (project.startDate) fields.push({ label: 'Started', value: new Date(project.startDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) });
  if (project.expectedEndDate) fields.push({ label: 'Expected end', value: new Date(project.expectedEndDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) });

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {fields.map((f) => (
          <div key={f.label}>
            <dt className="text-xs text-ink-500 font-medium">{f.label}</dt>
            <dd className="text-sm text-ink-100">{f.value}</dd>
          </div>
        ))}
      </dl>
      {project.description && (
        <p className="text-sm text-ink-300 pt-4 border-t border-ink-100/10">{project.description}</p>
      )}
    </div>
  );
}

function EditIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function MailIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M22 6l-10 7L2 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function TeamIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function SearchIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}
function ChevronDownIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}
