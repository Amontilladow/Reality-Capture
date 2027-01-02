import { useOutsideAccess } from '../../lib/hooks/use-outside-access';
import { outsideItems } from '../../components/layout/nav-config';
import { useRef, useState } from 'react';
import { apiErrorMessage } from '../../lib/api/client';
import { useParams, Link, Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectPhase } from '@engineeringos/types';
import { PROJECT_PHASE_LABELS } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { Menu } from '../../components/ui/Menu';
import { Collapsible } from '../../components/ui/Collapsible';
import { HierarchyTree } from '../../components/hierarchy/HierarchyTree';
import { AddHierarchyNodeModal } from '../../components/hierarchy/AddHierarchyNodeModal';
import { CaptureGrid } from '../../components/captures/CaptureGrid';
import { EditProjectModal } from '../../components/projects/EditProjectModal';
import { ManageMembersModal } from '../../components/projects/ManageMembersModal';
import { EmailComposerModal } from '../../components/email/EmailComposerModal';
import { RecentActivityList, BimProcessing } from '../../components/overview/ProjectDashboard';
import { Greeting } from '../../components/command-center/Greeting';
import { ProjectSummary } from '../../components/command-center/ProjectSummary';
import { AttentionCenter, type AttentionFilter } from '../../components/command-center/AttentionCenter';
import { usePreferences } from '../../components/command-center/hooks';
import { getCommandCenter } from '../../lib/api/workspace.api';
import { openGlobalSearch } from '../../lib/global-search';
import { useProjectBriefing } from '../../components/overview/useProjectBriefing';
import { useRecentActivity, bimSummary } from '../../components/overview/overview-data';
import { getProject, getHierarchy, getMembers, updateBuilding, deleteBuilding } from '../../lib/api/projects.api';
import { listCaptures } from '../../lib/api/captures.api';
import { useAuthStore } from '../../store/auth.store';
import { EditIcon, PlusIcon, SearchIcon } from '../../components/ui/icons';
import { canDeleteBuildingByRole } from '@engineeringos/types';
import { projectKeys, captureKeys, commandCenterKeys } from '../../lib/query-keys';
import { useRealityCapture } from '../../lib/hooks/use-reality-capture';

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
  const [attentionFilter, setAttentionFilter] = useState<AttentionFilter>('all');
  const attentionRef = useRef<HTMLElement>(null);
  const { hour12 } = usePreferences();
  const showOverdue = () => {
    setAttentionFilter('overdue');
    attentionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  // Same projectKeys.members(projectId) query AppShell/ProjectContextPanel already
  // run; shares their cache entry. This Overview page pulls from several
  // modules (hierarchy, captures) a 'subcontractor' project member has no
  // access to (SubcontractorRfiAccessGuard): they land here the same way
  // anyone does (clicking a project card), so this redirects them straight
  // to the one page they actually have, rather than showing an Overview
  // that's mostly 403s. AppShell's own nav never links here for them.
  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });
  const isSubcontractor = (membersQuery.data ?? []).some((m) => m.userId === currentUser?.id && m.role === 'subcontractor');
  const myProjectRole = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id)?.role;

  // The Overview is a summary: a greeting with the time, where the project stands, four figures and
  // one list of what needs attention. Everything else (activity, BIM,
  // buildings and captures, project details) is folded. Creating records,
  // the calendar and personal notes live on their own pages, never here.
  const outside = useOutsideAccess(projectId);
  const overviewEnabled = Boolean(projectId) && membersQuery.isSuccess && !isSubcontractor && !outside;
  const brief = useProjectBriefing(projectId!, overviewEnabled);
  const activity = useRecentActivity(projectId!, overviewEnabled);
  // The figures and the attention list: one server-side aggregation.
  const cc = useQuery({
    queryKey: commandCenterKeys.project(projectId),
    queryFn: () => getCommandCenter(projectId!),
    enabled: overviewEnabled,
  });

  const buildingPhaseMutation = useMutation({
    mutationFn: ({ buildingId, phase }: { buildingId: string; phase: ProjectPhase | '' }) =>
      updateBuilding(projectId!, buildingId, { phase: phase || undefined }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.hierarchy(projectId) }),
  });

  const [buildingDeleteError, setBuildingDeleteError] = useState<string | null>(null);
  const canDeleteBuilding = Boolean(currentUser) && (canDeleteBuildingByRole(currentUser!.companyRole) || myProjectRole === 'project_lead');
  const deleteBuildingMutation = useMutation({
    mutationFn: (buildingId: string) => deleteBuilding(projectId!, buildingId),
    onSuccess: () => { setBuildingDeleteError(null); queryClient.invalidateQueries({ queryKey: projectKeys.hierarchy(projectId) }); },
    onError: (e: unknown) => setBuildingDeleteError(apiErrorMessage(e)),
  });

  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId) && !isSubcontractor && !outside,
  });

  const { enabled: reality } = useRealityCapture();
  const capturesQuery = useQuery({
    queryKey: captureKeys.forLocation(projectId, selectedLocation?.id, reality),
    queryFn: () => listCaptures(projectId!, { locationId: selectedLocation?.id, perPage: 24, origin: reality ? 'site' : undefined }),
    // Only fetch once something is actually selected; there is no
    // "browse everything" view here by design; an unfiltered fetch would
    // just be every capture in the project dumped on screen at once.
    enabled: Boolean(projectId) && Boolean(selectedLocation) && !isSubcontractor && !outside,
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
  if (outside) {
    const [first] = outsideItems(outside);
    return first
      ? <Navigate to={`/projects/${projectId}/${first.to}`} replace />
      : <p className="p-8 text-sm text-ink-500">Your company has not been given access to anything on this project yet. Ask the main contractor’s administrator.</p>;
  }
  if (isSubcontractor) return <Navigate to={`/projects/${projectId}/rfis`} replace />;

  const project = projectQuery.data;
  const subtitle = project
    ? [STATUS_LABELS[project.status] ?? project.status, project.phase && PROJECT_PHASE_LABELS[project.phase], project.code, [project.city, project.country].filter(Boolean).join(', ')]
        .filter(Boolean)
        .join(' · ')
    : undefined;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: project?.name ?? 'Loading…' }]}
        title={project?.name ?? 'Loading…'}
        subtitle={subtitle}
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
          </>
        }
      />

      <div className="p-4 sm:p-6 space-y-4 sm:space-y-6">
        <Greeting />
        <ProjectSummary projectId={projectId} brief={brief} data={cc.data} isLoading={cc.isLoading} isError={cc.isError} onShowOverdue={showOverdue} />
        <AttentionCenter ref={attentionRef} projectId={projectId} data={cc.data} isLoading={cc.isLoading} isError={cc.isError}
          filter={attentionFilter} onFilter={setAttentionFilter} hour12={hour12} />

        {/* One card with a row per section, not a card each. */}
        <div className="panel overflow-hidden divide-y divide-ink-100/10 [&>details]:rounded-none [&>details]:border-x-0 [&>details]:border-b-0 [&>details]:bg-transparent [&>details:first-child]:border-t-0">
          <Collapsible title="Recent activity" count={activity.entries.length || undefined} summary="Who changed what, latest first">
            <RecentActivityList activity={activity} projectId={projectId} />
          </Collapsible>
          <Collapsible title="BIM models" count={brief.bimModels?.length} summary={bimSummary(brief)}>
            <BimProcessing projectId={projectId} brief={brief} />
          </Collapsible>
          <Collapsible
            title="Buildings & captures"
            summary={hierarchyQuery.data ? hierarchySummary(hierarchyQuery.data) : undefined}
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
            <Collapsible title="Project details" summary="Dates, location and description">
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
function ChevronDownIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
