import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import aDownload from 'react-useanimations/lib/download';
import { confirmDialog } from '../../store/confirm.store';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { StatTile } from '../../components/ui/StatTile';
import { StatusBadge } from '../../components/ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import { getProject } from '../../lib/api/projects.api';
import { FilterTabs } from '../../components/layout/PageTabs';
import { Menu } from '../../components/ui/Menu';
import { RegisterList, RegisterRow } from '../../components/ui/Register';
import {
  SITE_DRAWING_SELECTABLE_STATUSES, listSiteDrawings, getSiteDrawingFilterOptions, getSiteDrawingSourceHealth, getSiteDrawingDashboardStats, listOfflinePackages,
  revalidateOfflinePackage, listReviewQueue, exportSiteDrawingRegister, bulkDeleteSiteDrawings, bulkDownloadSiteDrawings, bulkSetSiteDrawingWorkflowStatus,
  type SiteDrawingFilters, type SiteDrawingWorkflowStatus,
} from '../../lib/api/site-drawings.api';
import {
  WORKFLOW_STATUS_LABELS, WORKFLOW_STATUS_TONE, DOCUMENT_CLASSIFICATION_LABELS, sourceProviderLabel, formatVerifiedAt, needsApprovalWarning, drawingRegisterFields,
} from '../../components/site-drawings/siteDrawingDisplay';
import { RegisterSiteDrawingModal } from '../../components/site-drawings/RegisterSiteDrawingModal';
import { ImportDrawingsModal } from '../../components/site-drawings/ImportDrawingsModal';
import { ImportActivityModal } from '../../components/site-drawings/ImportActivityModal';
import { OrgMappingsModal } from '../../components/site-drawings/OrgMappingsModal';
import { SiteDrawingDetailDrawer } from '../../components/site-drawings/SiteDrawingDetailDrawer';
import { Listbox } from '../../components/ui/Listbox';
import { SiteDrawingPackageView } from '../../components/site-drawings/SiteDrawingPackageView';
import { useAuthStore } from '../../store/auth.store';
import { canDownloadDrawingPdfByRole } from '@engineeringos/types';
import { projectKeys } from '../../lib/query-keys';

const PER_PAGE = 25;
const EMPTY_FILTERS: Omit<SiteDrawingFilters, 'page' | 'perPage'> = {
  search: '', discipline: '', buildingOrZone: '', floorOrLevel: '', responsibleSubcontractor: '', workflowStatus: undefined,
};

// The hub opens on the register (one dense row per drawing); "By package"
// groups the same rows under each upload. A new key, so everyone starts on
// the register once (user test 19 Dec 2026).
type HubView = 'packages' | 'flat';
const VIEW_KEY = 'm4os.siteDrawingHub.view.v2';
function readView(): HubView {
  try { return localStorage.getItem(VIEW_KEY) === 'packages' ? 'packages' : 'flat'; } catch { return 'flat'; }
}

export default function SiteDrawingHubPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  // ?new=1 (the Overview's quick actions) opens the form straight away.
  const [newParams] = useSearchParams();
  const [registerOpen, setRegisterOpen] = useState(newParams.get('new') === '1');
  const [importOpen, setImportOpen] = useState(false);
  const [orgMappingsOpen, setOrgMappingsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityInitialTab, setActivityInitialTab] = useState<'batches' | 'review'>('batches');
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(newParams.get('drawing'));
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Desktop's table always shows its checkbox column; the phone card list
  // below 768px has no room for one by default, so without an explicit
  // select mode there is no way at all to enter bulk-select on a phone --
  // the same gap already found and fixed on the Issues list.
  const [mobileSelecting, setMobileSelecting] = useState(false);
  const [view, setViewState] = useState<HubView>(readView);
  function setView(next: HubView) {
    setViewState(next);
    setSelectedIds(new Set());
    setMobileSelecting(false);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage unavailable: the choice just is not remembered */ }
  }

  // Search is server-side (brief section 10: indexed queries, not a
  // client-side filter over a fully fetched register): debounced so
  // every keystroke doesn't fire a request.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, search: searchInput })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);
  useEffect(() => { setPage(1); }, [filters]);

  const projectQuery = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: Boolean(projectId) });
  const dashboardStatsQuery = useQuery({ queryKey: ['site-drawing-dashboard-stats', projectId], queryFn: () => getSiteDrawingDashboardStats(projectId!), enabled: Boolean(projectId) });
  const filterOptionsQuery = useQuery({ queryKey: ['site-drawing-filter-options', projectId], queryFn: () => getSiteDrawingFilterOptions(projectId!), enabled: Boolean(projectId) });
  const sourceHealthQuery = useQuery({ queryKey: ['site-drawing-source-health', projectId], queryFn: () => getSiteDrawingSourceHealth(projectId!), enabled: Boolean(projectId) });
  const offlinePackagesQuery = useQuery({ queryKey: ['site-drawing-offline-packages', projectId], queryFn: () => listOfflinePackages(projectId!), enabled: Boolean(projectId) });
  const reviewQueueQuery = useQuery({ queryKey: ['site-drawing-review-queue', projectId], queryFn: () => listReviewQueue(projectId!), enabled: Boolean(projectId) });

  const listQuery = useQuery({
    queryKey: ['site-drawings', projectId, filters, page],
    queryFn: () => listSiteDrawings(projectId!, { ...filters, page, perPage: PER_PAGE }),
    enabled: Boolean(projectId) && view === 'flat',
  });

  // Reconnect revalidation (brief section 8): on coming back online, check
  // every locally stored package against the source for a changed,
  // superseded, or withdrawn revision; never silently assumed still
  // current just because the bytes are sitting in IndexedDB.
  useEffect(() => {
    if (!projectId) return;
    function revalidateAll() {
      const packages = offlinePackagesQuery.data ?? [];
      Promise.all(
        packages
          .filter((p) => p.status === 'COMPLETE' || p.status === 'STALE')
          .map((p) => revalidateOfflinePackage(projectId!, p.id).catch(() => null)),
      ).finally(() => {
        queryClient.invalidateQueries({ queryKey: ['site-drawing-offline-packages', projectId] });
      });
    }
    window.addEventListener('online', revalidateAll);
    return () => window.removeEventListener('online', revalidateAll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, offlinePackagesQuery.data]);

  const offlineDrawingIds = useMemo(
    () => new Set((offlinePackagesQuery.data ?? []).filter((p) => p.status === 'COMPLETE' || p.status === 'STALE').map((p) => p.drawingId)),
    [offlinePackagesQuery.data],
  );

  const total = listQuery.data?.meta?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));
  const drawings = listQuery.data?.data ?? [];
  const allSelected = drawings.length > 0 && drawings.every((d) => selectedIds.has(d.id));

  // Bulk PDF download: offered to the same people as the single "Download PDF" button. The server checks again.
  const user = useAuthStore((st) => st.user);
  const canBulkDownload = Boolean(user && canDownloadDrawingPdfByRole(user.companyRole));
  const [bulkDownloadError, setBulkDownloadError] = useState<string | null>(null);
  const bulkDownloadMutation = useMutation({
    mutationFn: () => bulkDownloadSiteDrawings(projectId!, [...selectedIds]),
    onMutate: () => setBulkDownloadError(null),
    onError: async (err) => {
      // The error body of a file download arrives as a Blob; read the server's message out of it when there is one.
      const data = (err as { response?: { data?: unknown } })?.response?.data;
      if (data instanceof Blob) {
        try {
          const body = JSON.parse(await data.text());
          setBulkDownloadError(body?.error?.message ?? body?.message ?? 'The download failed.');
          return;
        } catch { /* fall through */ }
      }
      setBulkDownloadError(apiErrorMessage(err));
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteSiteDrawings(projectId!, [...selectedIds]),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['site-drawings', projectId] });
      queryClient.invalidateQueries({ queryKey: ['site-drawing-dashboard-stats', projectId] });
      setSelectedIds(new Set());
      setMobileSelecting(false);
    },
  });

  // Batch status-setting: alongside (never instead of) the per-drawing
  // picker in SiteDrawingDetailDrawer -- for clearing e.g. "Status
  // unknown" across a whole just-imported batch in one action.
  const bulkStatusMutation = useMutation({
    mutationFn: (status: SiteDrawingWorkflowStatus) => bulkSetSiteDrawingWorkflowStatus(projectId!, [...selectedIds], status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['site-drawings', projectId] });
      queryClient.invalidateQueries({ queryKey: ['site-drawing-dashboard-stats', projectId] });
      setSelectedIds(new Set());
      setMobileSelecting(false);
    },
  });
  const hasActiveFilters = Boolean(
    filters.search || filters.discipline || filters.buildingOrZone || filters.floorOrLevel || filters.responsibleSubcontractor || filters.workflowStatus,
  );

  async function handleExport() {
    if (!projectId) return;
    setExportBusy(true);
    setExportError('');
    const date = new Date().toISOString().slice(0, 10);
    const projectLabel = (projectQuery.data?.code ?? projectQuery.data?.name ?? 'drawing-register').replace(/[^a-z0-9-]+/gi, '-');
    try {
      await exportSiteDrawingRegister(projectId, filters, `${projectLabel}-drawing-register-${date}.xlsx`);
    } catch (err) {
      setExportError(apiErrorMessage(err));
    } finally {
      setExportBusy(false);
    }
  }

  if (!projectId) return null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: projectQuery.data?.name ?? 'Loading…', to: `/projects/${projectId}` }, { label: 'Site drawings' }]}
        title="Site drawings"
        subtitle="Register, import and verify the project's drawings and their approval status"
        actions={
          // One primary action; the rest sit under More (user test 19 Dec
          // 2026: five buttons filled half a phone screen).
          <div className="flex items-center gap-2">
            <Menu
              label="More drawing actions"
              buttonContent={<>More{(reviewQueueQuery.data?.length ?? 0) > 0 ? ` (${reviewQueueQuery.data!.length})` : ''} <span aria-hidden="true">▾</span></>}
              sections={[{
                items: [
                  ...(view === 'flat' && drawings.length > 0 ? [{ label: mobileSelecting ? 'Stop selecting' : 'Select drawings', onSelect: () => { setMobileSelecting(!mobileSelecting); setSelectedIds(new Set()); } }] : []),
                  { label: `Import activity${(reviewQueueQuery.data?.length ?? 0) > 0 ? ` (${reviewQueueQuery.data!.length} to review)` : ''}`, onSelect: () => { setActivityInitialTab('batches'); setActivityOpen(true); } },
                  { label: 'Import package', onSelect: () => setImportOpen(true) },
                  { label: 'Organizations', onSelect: () => setOrgMappingsOpen(true) },
                  { label: exportBusy ? 'Exporting…' : 'Export to Excel', onSelect: () => { void handleExport(); }, disabled: exportBusy },
                ],
              }]}
            />
            <button onClick={() => setRegisterOpen(true)} className="btn-primary">Register a drawing</button>
          </div>
        }
      />
      <div className="p-4 sm:p-6 space-y-4">
        {exportError && <p className="field-error">{exportError}</p>}
        {sourceHealthQuery.data && !sourceHealthQuery.data.reachable && (
          <div className="panel p-4 border border-warn/40 bg-warn/5 text-xs text-ink-100">
            {sourceProviderLabel(sourceHealthQuery.data.provider)} source is currently unreachable
            {sourceHealthQuery.data.detail ? `: ${sourceHealthQuery.data.detail}` : '.'} Drawing data shown below may be out of date.
          </div>
        )}

        {dashboardStatsQuery.data && (
          <div className="space-y-2">
            <SectionHeader title="Register overview" tone="teal" />
            <div className="stat-strip">
              <StatTile label="Total drawings" value={dashboardStatsQuery.data.total} />
              <StatTile label="Current authorized" value={dashboardStatsQuery.data.currentAuthorized} tone="ok" />
              <StatTile label="Superseded" value={dashboardStatsQuery.data.superseded} />
              <StatTile label="Under review" value={dashboardStatsQuery.data.underReview} tone="warn" />
              <StatTile label="Requiring attention" value={dashboardStatsQuery.data.requiringAttention} tone="danger" />
              <StatTile label="Newly received (7d)" value={dashboardStatsQuery.data.newlyReceived} tone="teal" />
              <StatTile label="Revision activity (7d)" value={dashboardStatsQuery.data.recentRevisionActivity} tone="teal" />
            </div>
          </div>
        )}

        <FilterTabs
          label="Hub view"
          value={view}
          onChange={setView}
          tabs={[{ value: 'flat', label: 'Register' }, { value: 'packages', label: 'By package' }]}
        />

        {view === 'packages' && (
          <SiteDrawingPackageView projectId={projectId} disciplines={filterOptionsQuery.data?.disciplines ?? []} onOpenDrawing={setSelectedDrawingId} />
        )}

        {view === 'flat' && (
        <>
        <div className="space-y-2">
          <input
            type="search" placeholder="Search drawing number, title…" aria-label="Search drawings" value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="field-input w-full text-sm"
          />
          <div className="chip-row items-center">
          <Listbox aria-label="Workflow status"
            value={filters.workflowStatus ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, workflowStatus: (e.target.value || undefined) as SiteDrawingWorkflowStatus | undefined }))}
            className="field-input w-auto text-xs !py-2"
          >
            <option value="">All statuses</option>
            {[...SITE_DRAWING_SELECTABLE_STATUSES, 'SUPERSEDED' as const].map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
          </Listbox>
          <Listbox aria-label="Discipline" value={filters.discipline} onChange={(e) => setFilters((f) => ({ ...f, discipline: e.target.value }))} className="field-input w-auto text-xs !py-2">
            <option value="">All disciplines</option>
            {(filterOptionsQuery.data?.disciplines ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
          </Listbox>
          <Listbox aria-label="Building or zone" value={filters.buildingOrZone} onChange={(e) => setFilters((f) => ({ ...f, buildingOrZone: e.target.value }))} className="field-input w-auto text-xs !py-2">
            <option value="">All buildings / zones</option>
            {(filterOptionsQuery.data?.buildingsOrZones ?? []).map((b) => <option key={b} value={b}>{b}</option>)}
          </Listbox>
          <Listbox aria-label="Floor or level" value={filters.floorOrLevel} onChange={(e) => setFilters((f) => ({ ...f, floorOrLevel: e.target.value }))} className="field-input w-auto text-xs !py-2">
            <option value="">All floors / levels</option>
            {(filterOptionsQuery.data?.floorsOrLevels ?? []).map((l) => <option key={l} value={l}>{l}</option>)}
          </Listbox>
          <Listbox aria-label="Responsible subcontractor" value={filters.responsibleSubcontractor} onChange={(e) => setFilters((f) => ({ ...f, responsibleSubcontractor: e.target.value }))} className="field-input w-auto text-xs !py-2">
            <option value="">All subcontractors</option>
            {(filterOptionsQuery.data?.subcontractors ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
          </Listbox>
          {hasActiveFilters && (
            <button onClick={() => { setSearchInput(''); setFilters(EMPTY_FILTERS); }} className="btn-ghost !px-2 !py-2">
              Reset filters
            </button>
          )}
          </div>
        </div>

        {listQuery.isLoading && <div className="panel tick-frame p-10 text-center text-sm text-ink-500">Loading drawings…</div>}

        {listQuery.isError && (
          <div className="panel tick-frame p-10 text-center space-y-2">
            <p className="text-sm text-danger">{apiErrorMessage(listQuery.error)}</p>
            <button onClick={() => listQuery.refetch()} className="btn-secondary !px-4 !py-2 ">Retry</button>
          </div>
        )}

        {!listQuery.isLoading && !listQuery.isError && (
          <>
            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2 tick-frame panel px-4 py-2 flex-wrap">
                <span className="text-sm font-medium">{selectedIds.size} selected</span>
                <span className="text-xs text-ink-500 ml-auto">Set status:</span>
                <Listbox aria-label="Set status for selected drawings"
                  value=""
                  disabled={bulkStatusMutation.isPending}
                  onChange={async (e) => {
                    const status = e.target.value as SiteDrawingWorkflowStatus;
                    if (!status) return;
                    if (await confirmDialog(`Set ${selectedIds.size} selected drawing(s) to "${WORKFLOW_STATUS_LABELS[status]}"?`)) {
                      bulkStatusMutation.mutate(status);
                    }
                  }}
                  className="field-input w-auto text-xs !py-2"
                >
                  <option value="" hidden>{bulkStatusMutation.isPending ? 'Updating…' : 'Choose a status…'}</option>
                  {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
                </Listbox>
                {canBulkDownload && (
                  <AnimatedButton animation={aDownload} interaction="hover"
                    onClick={() => bulkDownloadMutation.mutate()}
                    disabled={bulkDownloadMutation.isPending || selectedIds.size > 25}
                    title={selectedIds.size > 25 ? 'Select at most 25 drawings per download' : 'Download the current revision of each selected drawing as one ZIP of stamped PDFs'}
                    className="btn-secondary !px-4 !py-2 text-sm"
                  >
                    {bulkDownloadMutation.isPending ? 'Preparing ZIP…' : 'Download PDFs (ZIP)'}
                  </AnimatedButton>
                )}
                <AnimatedButton animation={aTrash} interaction="hover"
                  onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} drawing(s) and their entire revision history? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
                  disabled={bulkDeleteMutation.isPending}
                  className="btn-danger !px-4 !py-2 text-sm"
                >
                  {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
                </AnimatedButton>
                {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
                {bulkDownloadError && <span className="text-xs text-danger">{bulkDownloadError}</span>}
                {bulkStatusMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkStatusMutation.error)}</span>}
              </div>
            )}

            {/* Desktop/tablet: table */}
            <div className="panel tick-frame overflow-hidden hidden md:block">
              <div className="overflow-x-auto" tabIndex={0}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                      <th className="px-4 py-2 font-medium w-8">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={() => setSelectedIds(allSelected ? new Set() : new Set(drawings.map((d) => d.id)))}
                        />
                      </th>
                      {/* Number, title, revision and approval status first, so the
                          status is always on screen; the supporting columns follow
                          and the least used drop out below very wide screens. */}
                      <th className="px-4 py-2 font-medium">Drawing No.</th>
                      <th className="px-4 py-2 font-medium">Title</th>
                      <th className="px-4 py-2 font-medium">Rev.</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium">Discipline</th>
                      <th className="px-4 py-2 font-medium hidden xl:table-cell">Subcontractor</th>
                      <th className="px-4 py-2 font-medium hidden 2xl:table-cell">Originator</th>
                      <th className="px-4 py-2 font-medium hidden 2xl:table-cell">Source</th>
                      <th className="px-4 py-2 font-medium">Last verified</th>
                      <th className="px-4 py-2 font-medium hidden 2xl:table-cell">Offline</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drawings.map((d) => (
                      <tr key={d.id} onClick={() => setSelectedDrawingId(d.id)} className="border-b border-base-700/60 last:border-0 cursor-pointer hover:bg-base-700">
                        <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(d.id)}
                            onChange={() => setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(d.id)) next.delete(d.id); else next.add(d.id);
                              return next;
                            })}
                          />
                        </td>
                        <td className="px-4 py-2 min-w-48 max-w-xs font-mono text-xs font-semibold text-ink-100 break-words">{d.drawingNumber}</td>
                        <td className="px-4 py-2 min-w-48 max-w-md">
                          <div className="text-ink-100 leading-snug break-words">{d.drawingTitle}</div>
                          {d.buildingOrZone && <div className="text-xs text-ink-500 break-words">{d.buildingOrZone}{d.floorOrLevel ? ` · ${d.floorOrLevel}` : ''}</div>}
                        </td>
                        <td className="px-4 py-2 font-mono font-semibold text-ink-100 whitespace-nowrap">{d.currentRevision?.revisionNumber ?? '—'}</td>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-2">
                            <StatusBadge tone={WORKFLOW_STATUS_TONE[d.currentWorkflowStatus]} label={WORKFLOW_STATUS_LABELS[d.currentWorkflowStatus]} dot />
                            {d.currentRevision && d.currentRevision.documentClassification !== 'CONSTRUCTION' && <StatusBadge tone="neutral" label={DOCUMENT_CLASSIFICATION_LABELS[d.currentRevision.documentClassification]} />}
                            {needsApprovalWarning(d.currentWorkflowStatus) && <span title="Approval status needs attention" className="inline-flex text-warn"><svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3 2 21h20L12 3Z" strokeLinejoin="round" /><path d="M12 10v5M12 18h.01" strokeLinecap="round" /></svg><span className="sr-only">Approval status needs attention</span></span>}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-ink-300 whitespace-nowrap">{d.discipline ?? '—'}</td>
                        <td className="px-4 py-2 hidden xl:table-cell text-ink-300 whitespace-nowrap">{d.responsibleSubcontractor ?? '—'}</td>
                        <td className="px-4 py-2 hidden 2xl:table-cell text-ink-300 whitespace-nowrap">{d.originator ?? '—'}</td>
                        <td className="px-4 py-2 hidden 2xl:table-cell text-ink-300 whitespace-nowrap">{sourceProviderLabel(d.currentRevision?.sourceProvider ?? d.sourceProvider)}</td>
                        <td className="px-4 py-2 text-ink-500 whitespace-nowrap">{formatVerifiedAt(d.currentRevision?.lastVerifiedAt ?? d.currentRevision?.updatedAt)}</td>
                        <td className="px-4 py-2 hidden 2xl:table-cell whitespace-nowrap">{offlineDrawingIds.has(d.id) && <StatusBadge tone="info" label="Offline" />}</td>
                      </tr>
                    ))}
                    {drawings.length === 0 && (
                      <tr><td colSpan={11} className="px-4 py-10 text-center text-ink-500">No drawings match the current filters.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Phones: the register, one dense row per drawing. */}
            <div className="md:hidden">
              {drawings.length === 0 ? (
                <div className="panel p-8 text-center text-sm text-ink-500">No drawings match the current filters.</div>
              ) : (
                <RegisterList label="Drawings">
                  {drawings.map((d) => {
                    const f = drawingRegisterFields(d);
                    return (
                      <RegisterRow
                        key={d.id} code={f.code} codeLabel={f.codeLabel} tone={f.tone} meta={f.meta}
                        number={d.drawingNumber} title={d.drawingTitle} onOpen={() => setSelectedDrawingId(d.id)}
                        selection={mobileSelecting ? {
                          checked: selectedIds.has(d.id), label: `Select drawing ${d.drawingNumber}`,
                          onToggle: () => setSelectedIds((prev) => { const next = new Set(prev); if (next.has(d.id)) next.delete(d.id); else next.add(d.id); return next; }),
                        } : undefined}
                      />
                    );
                  })}
                </RegisterList>
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-ink-500 px-2">
                <span>Page {page} of {totalPages} · {total} drawing{total === 1 ? '' : 's'}</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Previous</button>
                  <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
        </>
        )}
      </div>

      {registerOpen && <RegisterSiteDrawingModal open onClose={() => setRegisterOpen(false)} projectId={projectId} />}
      {importOpen && (
        <ImportDrawingsModal
          open
          onClose={() => setImportOpen(false)}
          projectId={projectId}
          onCreated={() => { setActivityInitialTab('batches'); setActivityOpen(true); }}
        />
      )}
      {activityOpen && (
        <ImportActivityModal open onClose={() => setActivityOpen(false)} projectId={projectId} initialTab={activityInitialTab} />
      )}
      {orgMappingsOpen && <OrgMappingsModal open onClose={() => setOrgMappingsOpen(false)} projectId={projectId} />}
      {selectedDrawingId && <SiteDrawingDetailDrawer projectId={projectId} drawingId={selectedDrawingId} onClose={() => setSelectedDrawingId(null)} />}
    </>
  );
}
