import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import { siteDrawingKeys } from '../../lib/query-keys';
import aTrash from 'react-useanimations/lib/trash2';
import aDownload from 'react-useanimations/lib/download';
import { confirmDialog, textDialog } from '../../store/confirm.store';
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
import { RegisterRow } from '../../components/ui/Register';
import { DataGrid, type DataGridColumn } from '../../components/ui/DataGrid';
import {
  SITE_DRAWING_SELECTABLE_STATUSES, listSiteDrawings, getSiteDrawingFilterOptions, getSiteDrawingSourceHealth, getSiteDrawingDashboardStats, listOfflinePackages,
  revalidateOfflinePackage, listReviewQueue, exportSiteDrawingRegister, bulkDeleteSiteDrawings, bulkDownloadSiteDrawings, bulkSetSiteDrawingWorkflowStatus,
  getDocumentHubCounts, getSiteDrawing, DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS,
  type SiteDrawingFilters, type SiteDrawingWorkflowStatus, type SiteDrawingWithCurrentRevision, type DocumentCategory, type DisciplineTab, type ContractorPartyType,
} from '../../lib/api/site-drawings.api';
import { listProjectContractors } from '../../lib/api/project-contractors.api';
import { DocumentsHubTabs, documentsHubDisciplines } from '../../components/site-drawings/DocumentsHubTabs';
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
import { canDownloadDrawingPdfByRole, canReviewEdarByRole, EDAR_REGISTER_FILTERS, EDAR_REGISTER_FILTER_LABELS, type EdarRegisterFilter } from '@engineeringos/types';
import { bulkEngineeringReview, type EdarBulkAction } from '../../lib/api/edar.api';
import { edarKeys } from '../../lib/query-keys';
import { EngineeringReviewDashboard } from '../../components/site-drawings/edar/EngineeringReviewDashboard';
import { SubmitForReviewModal } from '../../components/site-drawings/edar/SubmitForReviewModal';
import { M4ReleaseBadge, SlaCell } from '../../components/site-drawings/edar/edarDisplay';
import { projectKeys } from '../../lib/query-keys';
import { usePage } from '../../lib/hooks/use-page';
import { useDocumentPermissions } from '../../lib/hooks/use-document-permissions';

const PER_PAGE = 25;
const EMPTY_FILTERS: Omit<SiteDrawingFilters, 'page' | 'perPage' | 'documentCategory' | 'disciplineTab'> = {
  search: '', discipline: '', buildingOrZone: '', floorOrLevel: '', responsibleSubcontractor: '', workflowStatus: undefined, contractorId: '', edar: undefined,
};

// Projects Documents Hub: the open category and discipline live in the address (?category=&discipline=), so a
// link, Back and a refresh land on the same register. No category = Site Drawings, as every existing link expects.
function readCategory(v: string | null): DocumentCategory {
  return v && (DOCUMENT_CATEGORIES as readonly string[]).includes(v) ? (v as DocumentCategory) : 'SITE_DRAWING';
}
function readDiscipline(v: string | null): DisciplineTab | null {
  return v && v in DISCIPLINE_TAB_LABELS ? (v as DisciplineTab) : null;
}

// The hub opens on the register (one dense row per drawing); "By package"
// groups the same rows under each upload. A new key, so everyone starts on
// the register once (user test 19 Dec 2026).
type HubView = 'packages' | 'flat';
const VIEW_KEY = 'm4os.siteDrawingHub.view.v2';
// The hub's dialogs: only one is open at a time.
type HubPanel = 'register' | 'import' | 'orgMappings' | 'activity';
function readView(): HubView {
  try { return localStorage.getItem(VIEW_KEY) === 'packages' ? 'packages' : 'flat'; } catch { return 'flat'; }
}

export default function SiteDrawingHubPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // ?new=1 opens the form straight away.
  const [newParams, setSearchParams] = useSearchParams();
  const category = readCategory(newParams.get('category'));
  const rawDiscipline = readDiscipline(newParams.get('discipline'));
  // Site Drawings: Main Contractor / Subcontractor row above the disciplines (URL keeps the choice; none = All).
  const partyParam = newParams.get('party');
  const party: ContractorPartyType | null = partyParam === 'main_contractor' || partyParam === 'subcontractor' ? partyParam : null;
  const isDrawings = category === 'SITE_DRAWING';
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const noun = isDrawings ? { one: 'drawing', many: 'drawings', Many: 'Drawings' } : { one: 'document', many: 'documents', Many: 'Documents' };
  // Back to page 1 whenever the filters, category, discipline or party change (reset during render, so the stale page
  // is never fetched).
  const [page, setPage] = usePage([filters, category, rawDiscipline, party]);
  const [panel, setPanel] = useState<HubPanel | null>(newParams.get('new') === '1' ? 'register' : null);
  // Closing a dialog leaves any dialog opened in the same step (Import then Import activity) open.
  const closePanel = (which: HubPanel) => setPanel((p) => (p === which ? null : p));
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(newParams.get('drawing'));
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Desktop's table always shows its checkbox column; the phone card list
  // below 768px has no room for one by default, so without an explicit
  // select mode there is no way at all to enter bulk-select on a phone --
  // the same gap already found and fixed on the Issues list.
  const [mobileSelecting, setMobileSelecting] = useState(false);
  const [storedView, setViewState] = useState<HubView>(readView);
  // "By package" groups drawing uploads; the other categories always show their register.
  const view: HubView = isDrawings ? storedView : 'flat';
  // A dashboard figure filters the register, so it switches to the register view.
  function setStoredFlat() { if (storedView !== 'flat') setView('flat'); }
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
  function changeParty(p: ContractorPartyType | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (p) next.set('party', p); else next.delete('party');
      return next;
    }, { replace: true });
  }

  function openTab(nextCategory: DocumentCategory, nextDiscipline: DisciplineTab | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextCategory === 'SITE_DRAWING') next.delete('category'); else next.set('category', nextCategory);
      if (nextDiscipline) next.set('discipline', nextDiscipline); else next.delete('discipline');
      if (nextCategory !== category) next.delete('party');
      next.delete('new');
      return next;
    }, { replace: true });
    if (nextCategory !== category) {
      setFilters(EMPTY_FILTERS);
      setSearchInput('');
    }
    setSelectedIds(new Set());
    setMobileSelecting(false);
  }

  // A link to one document (a notification, ?drawing=…) that does not name its category opens the document's own
  // tab once it is known. Same query key as the detail drawer, so this reads the drawer's request, not a second one.
  const [linkedDrawingId] = useState(() => (newParams.get('category') ? null : newParams.get('drawing')));
  const linkedDrawingQuery = useQuery({
    queryKey: siteDrawingKeys.detail(projectId, linkedDrawingId), queryFn: () => getSiteDrawing(projectId!, linkedDrawingId!),
    enabled: Boolean(projectId && linkedDrawingId),
  });
  const linkedCategory = linkedDrawingQuery.data?.documentCategory;
  useEffect(() => {
    if (linkedCategory && linkedCategory !== 'SITE_DRAWING' && linkedCategory !== category) openTab(linkedCategory, null);
    // Only when the linked document's category first arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedCategory]);

  const projectQuery = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: Boolean(projectId) });
  const dashboardStatsQuery = useQuery({ queryKey: siteDrawingKeys.dashboardStats(projectId, category), queryFn: () => getSiteDrawingDashboardStats(projectId!, category), enabled: Boolean(projectId) });
  const filterOptionsQuery = useQuery({ queryKey: siteDrawingKeys.filterOptions(projectId, category), queryFn: () => getSiteDrawingFilterOptions(projectId!, category), enabled: Boolean(projectId) });
  const can = useDocumentPermissions(projectId);
  const hubCountsQuery = useQuery({ queryKey: siteDrawingKeys.hubCounts(projectId), queryFn: () => getDocumentHubCounts(projectId!), enabled: Boolean(projectId) });
  const contractorsQuery = useQuery({
    queryKey: projectKeys.contractors(projectId, rule.fixedPartyType),
    queryFn: () => listProjectContractors(projectId!, rule.fixedPartyType ?? undefined),
    enabled: Boolean(projectId) && !isDrawings,
  });
  // A discipline the category does not offer (an old link) falls back to "All".
  const disciplineTab = rawDiscipline && documentsHubDisciplines(category, hubCountsQuery.data).concat(isDrawings ? ['OTHER'] : []).includes(rawDiscipline) ? rawDiscipline : null;
  const sourceHealthQuery = useQuery({ queryKey: siteDrawingKeys.sourceHealth(projectId), queryFn: () => getSiteDrawingSourceHealth(projectId!), enabled: Boolean(projectId) });
  const offlinePackagesQuery = useQuery({ queryKey: siteDrawingKeys.offlinePackages(projectId), queryFn: () => listOfflinePackages(projectId!), enabled: Boolean(projectId) });
  const reviewQueueQuery = useQuery({ queryKey: siteDrawingKeys.reviewQueue(projectId), queryFn: () => listReviewQueue(projectId!), enabled: Boolean(projectId) });

  const listFilters: Omit<SiteDrawingFilters, 'page' | 'perPage'> = {
    ...filters, contractorId: filters.contractorId || undefined,
    ...(isDrawings ? {} : { documentCategory: category }), ...(disciplineTab ? { disciplineTab } : {}),
    ...(isDrawings && party ? { party } : {}),
    ...(isDrawings ? {} : { edar: undefined }),
  };
  const listQuery = useQuery({
    queryKey: siteDrawingKeys.list(projectId, listFilters, page),
    queryFn: () => listSiteDrawings(projectId!, { ...listFilters, page, perPage: PER_PAGE }),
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
        queryClient.invalidateQueries({ queryKey: siteDrawingKeys.offlinePackages(projectId) });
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

  // The register's columns: number, title, revision and approval status
  // first, so the status is always on screen; the least used start hidden
  // and can be turned on under Columns.
  const drawingColumns: DataGridColumn<SiteDrawingWithCurrentRevision>[] = [
    { id: 'number', header: isDrawings ? 'Drawing No.' : 'Document No.', size: 270, minSize: 140, hideable: false, value: (d) => d.drawingNumber, className: 'font-mono text-xs font-semibold text-ink-100' },
    {
      id: 'title', header: 'Title', size: 300, minSize: 160, hideable: false, value: (d) => d.drawingTitle,
      cell: (d) => (
        <>
          <div className="text-ink-100 leading-snug">{d.drawingTitle}</div>
          {d.buildingOrZone && <div className="text-xs text-ink-500">{d.buildingOrZone}{d.floorOrLevel ? ` · ${d.floorOrLevel}` : ''}</div>}
        </>
      ),
    },
    { id: 'revision', header: 'Rev.', size: 100, minSize: 80, value: (d) => d.currentRevision?.revisionNumber, className: 'font-mono font-semibold text-ink-100' },
    {
      id: 'status', header: isDrawings ? 'Consultant status' : 'Status', size: 260, value: (d) => WORKFLOW_STATUS_LABELS[d.currentWorkflowStatus],
      cell: (d) => (
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge tone={WORKFLOW_STATUS_TONE[d.currentWorkflowStatus]} label={WORKFLOW_STATUS_LABELS[d.currentWorkflowStatus]} dot />
          {d.currentRevision && d.currentRevision.documentClassification !== 'CONSTRUCTION' && <StatusBadge tone="neutral" label={DOCUMENT_CLASSIFICATION_LABELS[d.currentRevision.documentClassification]} />}
          {needsApprovalWarning(d.currentWorkflowStatus) && <span title="Approval status needs attention" className="inline-flex text-warn"><svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3 2 21h20L12 3Z" strokeLinejoin="round" /><path d="M12 10v5M12 18h.01" strokeLinecap="round" /></svg><span className="sr-only">Approval status needs attention</span></span>}
        </div>
      ),
    },
    // EDAR (Site Drawings): the M4 Engineering release status, always separate from the consultant's status.
    ...(isDrawings ? [
      {
        id: 'm4release', header: 'M4 engineering release', size: 220, hideable: false, value: (d: SiteDrawingWithCurrentRevision) => d.edar?.m4ReleaseStatus ?? '',
        cell: (d: SiteDrawingWithCurrentRevision) => <M4ReleaseBadge status={d.edar?.m4ReleaseStatus ?? d.currentRevision?.m4ReleaseStatus} short />,
      },
      {
        id: 'pendingComments', header: 'Open comments', size: 120, value: (d: SiteDrawingWithCurrentRevision) => d.edar?.pendingCommentCount ?? 0,
        cell: (d: SiteDrawingWithCurrentRevision) => <span className={`tabular-nums ${(d.edar?.pendingCommentCount ?? 0) > 0 ? 'text-warn font-semibold' : 'text-ink-500'}`}>{d.edar?.pendingCommentCount ?? 0}</span>,
      },
      { id: 'reviewer', header: 'Reviewer', size: 160, value: (d: SiteDrawingWithCurrentRevision) => d.edar?.responsibleReviewerName ?? '', className: 'text-ink-300' },
      {
        id: 'submitted', header: 'Submitted', size: 130, value: (d: SiteDrawingWithCurrentRevision) => d.edar?.submittedAt ?? '',
        cell: (d: SiteDrawingWithCurrentRevision) => <span className="text-ink-500 text-xs">{d.edar?.submittedAt ? new Date(d.edar.submittedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'Not submitted'}</span>,
      },
      {
        id: 'sla', header: 'SLA (24 h)', size: 150, value: (d: SiteDrawingWithCurrentRevision) => d.edar?.slaDueAt ?? '',
        cell: (d: SiteDrawingWithCurrentRevision) => <SlaCell slaDueAt={d.edar?.slaDueAt} released={d.edar?.m4ReleaseStatus === 'RELEASED'} disposed={Boolean(d.edar && !d.edar.overdue && d.edar.slaDueAt && d.edar.m4ReleaseStatus !== 'PENDING_REVIEW' && d.edar.m4ReleaseStatus !== 'REVIEW_REQUIRED')} />,
      },
    ] : []),
    { id: 'discipline', header: 'Discipline', size: 140, value: (d) => d.discipline, className: 'text-ink-300' },
    ...(isDrawings
      ? [{ id: 'subcontractor', header: 'Subcontractor', size: 170, value: (d: SiteDrawingWithCurrentRevision) => d.responsibleSubcontractor, className: 'text-ink-300' }]
      : [
          { id: 'contractor', header: rule.fixedPartyType === 'main_contractor' ? 'Main contractor' : rule.fixedPartyType === 'subcontractor' ? 'Subcontractor' : 'Contractor', size: 190, hideable: false, value: (d: SiteDrawingWithCurrentRevision) => d.contractorName, className: 'text-ink-100' },
          ...(rule.fixedPartyType ? [] : [{
            id: 'submission', header: 'Submitted by', size: 150,
            value: (d: SiteDrawingWithCurrentRevision) => (d.submissionType === 'main_contractor' ? 'Main contractor' : d.submissionType === 'subcontractor' ? 'Subcontractor' : ''),
            className: 'text-ink-300',
          }]),
        ]),
    { id: 'category', header: 'Category', size: 190, defaultHidden: true, value: (d) => DOCUMENT_CATEGORY_RULES[d.documentCategory ?? 'SITE_DRAWING'].label, className: 'text-ink-300' },
    { id: 'originator', header: 'Originator', size: 150, defaultHidden: true, value: (d) => d.originator, className: 'text-ink-300' },
    { id: 'source', header: 'Source', size: 140, defaultHidden: true, value: (d) => sourceProviderLabel(d.currentRevision?.sourceProvider ?? d.sourceProvider), className: 'text-ink-300' },
    {
      id: 'verified', header: 'Last verified', size: 150, value: (d) => d.currentRevision?.lastVerifiedAt ?? d.currentRevision?.updatedAt,
      cell: (d) => <span className="text-ink-500">{formatVerifiedAt(d.currentRevision?.lastVerifiedAt ?? d.currentRevision?.updatedAt)}</span>,
    },
    {
      id: 'offline', header: 'Offline', size: 110, defaultHidden: true, value: (d) => (offlineDrawingIds.has(d.id) ? 'Offline' : ''),
      cell: (d) => (offlineDrawingIds.has(d.id) ? <StatusBadge tone="info" label="Offline" /> : null),
    },
  ];

  // Bulk PDF download: offered to the same people as the single "Download PDF" button. The server checks again.
  const user = useAuthStore((st) => st.user);
  const canBulkDownload = Boolean(user && canDownloadDrawingPdfByRole(user.companyRole));
  const [bulkDownloadError, setBulkDownloadError] = useState<string | null>(null);
  const [submitIds, setSubmitIds] = useState<string[] | null>(null);
  // EDAR bulk decisions (reviewers): start review, release, hold or resume every selected drawing. Each drawing is
  // checked on its own on the server; the summary names the ones that could not move and why.
  const canReviewEdar = Boolean(user && canReviewEdarByRole(user.companyRole));
  // Ticking rows is only useful to someone with at least one bulk action.
  const canSelect = can.approve || can.delete || canBulkDownload || (isDrawings && (can.add || canReviewEdar));
  const [edarBulkSummary, setEdarBulkSummary] = useState<string | null>(null);
  const edarBulkMutation = useMutation({
    mutationFn: (v: { action: EdarBulkAction; reason?: string }) => bulkEngineeringReview(projectId!, [...selectedIds], v.action, v.reason),
    onMutate: () => setEdarBulkSummary(null),
    onSuccess: (out, v) => {
      const verb = { start: 'Review started for', release: 'Released', hold: 'Placed on hold', resume: 'Review resumed for' }[v.action];
      const failed = out.results.filter((r) => !r.ok);
      const name = (id: string) => drawings.find((d) => d.id === id)?.drawingNumber ?? 'a drawing';
      setEdarBulkSummary(`${verb} ${out.done} of ${out.results.length}.${failed.length ? ` Not changed: ${failed.slice(0, 5).map((f) => `${name(f.drawingId)} (${f.error})`).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.` : ''}`);
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId!) });
      queryClient.invalidateQueries({ queryKey: edarKeys.dashboard(projectId!) });
      if (failed.length === 0) setSelectedIds(new Set());
    },
  });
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
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.dashboardStats(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.hubCounts(projectId) });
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
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.dashboardStats(projectId) });
      setSelectedIds(new Set());
      setMobileSelecting(false);
    },
  });
  const hasActiveFilters = Boolean(
    filters.search || filters.discipline || filters.buildingOrZone || filters.floorOrLevel || filters.responsibleSubcontractor || filters.workflowStatus || filters.contractorId || filters.edar,
  );

  async function handleExport() {
    if (!projectId) return;
    setExportBusy(true);
    setExportError('');
    const date = new Date().toISOString().slice(0, 10);
    const projectLabel = (projectQuery.data?.code ?? projectQuery.data?.name ?? 'drawing-register').replace(/[^a-z0-9-]+/gi, '-');
    const registerName = isDrawings ? 'drawing-register' : `${rule.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-register`;
    try {
      await exportSiteDrawingRegister(projectId, listFilters, `${projectLabel}-${registerName}-${date}.xlsx`);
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
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: projectQuery.data?.name ?? 'Loading…', to: `/projects/${projectId}` }, { label: 'Projects Documents Hub' }]}
        title="Projects Documents Hub"
        subtitle="Drawings, materials, calculations and method statements, with their revisions and approval status"
        actions={
          // One primary action; the rest sit under More (user test 19 Dec
          // 2026: five buttons filled half a phone screen).
          <div className="flex items-center gap-2">
            <Menu
              label="More drawing actions"
              buttonContent={<>More{(reviewQueueQuery.data?.length ?? 0) > 0 ? ` (${reviewQueueQuery.data!.length})` : ''} <span aria-hidden="true">▾</span></>}
              sections={[{
                items: [
                  ...(canSelect && view === 'flat' && drawings.length > 0 ? [{ label: mobileSelecting ? 'Stop selecting' : `Select ${noun.many}`, onSelect: () => { setMobileSelecting(!mobileSelecting); setSelectedIds(new Set()); } }] : []),
                  // On the drawing register the red button imports a package; registering a single drawing sits here.
                  // On the other categories the red button uploads one document; a ZIP package imports from here.
                  ...(can.add ? [isDrawings ? { label: 'Register a drawing', onSelect: () => setPanel('register') } : { label: 'Import package', onSelect: () => setPanel('import') }] : []),
                  { label: `Import activity${(reviewQueueQuery.data?.length ?? 0) > 0 ? ` (${reviewQueueQuery.data!.length} to review)` : ''}`, onSelect: () => setPanel('activity') },
                  // Number-pattern organizations belong to the drawing register.
                  ...(isDrawings && can.edit ? [
                    { label: 'Organizations', onSelect: () => setPanel('orgMappings') },
                  ] : []),
                  { label: exportBusy ? 'Exporting…' : 'Export to Excel', onSelect: () => { void handleExport(); }, disabled: exportBusy },
                ],
              }]}
            />
            {can.add && (isDrawings
              ? <button onClick={() => setPanel('import')} className="btn-primary">Import package</button>
              : <button onClick={() => setPanel('register')} className="btn-primary">Upload document</button>)}
          </div>
        }
      />
      <div className="p-4 sm:p-6 space-y-4">
        <DocumentsHubTabs
          category={category}
          discipline={disciplineTab}
          counts={hubCountsQuery.data}
          party={party}
          onPartyChange={changeParty}
          onCategoryChange={(c) => openTab(c, null)}
          onDisciplineChange={(d) => openTab(category, d)}
        />
        {exportError && <p className="field-error">{exportError}</p>}
        {sourceHealthQuery.data && !sourceHealthQuery.data.reachable && (
          <div className="panel p-4 border border-warn/40 bg-warn/5 text-xs text-ink-100">
            {sourceProviderLabel(sourceHealthQuery.data.provider)} source is currently unreachable
            {sourceHealthQuery.data.detail ? `: ${sourceHealthQuery.data.detail}` : '.'} Drawing data shown below may be out of date.
          </div>
        )}

        {dashboardStatsQuery.data && (
          <div className="space-y-2">
            <SectionHeader title={isDrawings ? 'Register overview' : `${rule.label} overview`} tone="teal" />
            {/* Phones: one line of the key counts instead of seven tiles, so the register starts on the first
                screen (phone check after PR 420, 24 Dec 2026: the tiles and tabs filled the whole first screen). */}
            <p className="md:hidden flex flex-wrap gap-x-4 gap-y-2 text-row-meta text-ink-300" data-testid="overview-compact">
              <span><strong className="text-ink-100 tabular-nums">{dashboardStatsQuery.data.total}</strong> total</span>
              <span><strong className="text-ok tabular-nums">{dashboardStatsQuery.data.currentAuthorized}</strong> {isDrawings ? 'consultant approved' : 'current'}</span>
              <span><strong className="text-warn tabular-nums">{dashboardStatsQuery.data.underReview}</strong> under review</span>
              <span><strong className={`tabular-nums ${dashboardStatsQuery.data.requiringAttention > 0 ? 'text-danger' : 'text-ink-100'}`}>{dashboardStatsQuery.data.requiringAttention}</strong> need attention</span>
              <span><strong className="text-ink-100 tabular-nums">{dashboardStatsQuery.data.superseded}</strong> superseded</span>
            </p>
            <div className="stat-strip hidden md:flex">
              <StatTile label={`Total ${noun.many}`} value={dashboardStatsQuery.data.total} />
              {/* Site Drawings: this counts Code A/B, not the M4 Engineering release, so it never says "authorized". */}
              <StatTile label={isDrawings ? 'Consultant approved' : 'Current authorized'} value={dashboardStatsQuery.data.currentAuthorized} tone="ok" />
              <StatTile label="Superseded" value={dashboardStatsQuery.data.superseded} />
              <StatTile label="Under review" value={dashboardStatsQuery.data.underReview} tone="warn" />
              <StatTile label="Requiring attention" value={dashboardStatsQuery.data.requiringAttention} tone="danger" />
              <StatTile label="Newly received (7d)" value={dashboardStatsQuery.data.newlyReceived} tone="teal" />
              <StatTile label="Revision activity (7d)" value={dashboardStatsQuery.data.recentRevisionActivity} tone="teal" />
            </div>
          </div>
        )}

        {isDrawings && (
          <EngineeringReviewDashboard
            projectId={projectId}
            active={filters.edar}
            onFilter={(f) => { setStoredFlat(); setFilters((x) => ({ ...x, edar: f })); }}
            onOpenDrawing={setSelectedDrawingId}
          />
        )}

        {isDrawings && (
        <FilterTabs
          label="Hub view"
          value={view}
          onChange={setView}
          tabs={[{ value: 'flat', label: 'Register' }, { value: 'packages', label: 'By package' }]}
        />
        )}

        {view === 'packages' && (
          <SiteDrawingPackageView projectId={projectId} disciplines={filterOptionsQuery.data?.disciplines ?? []} onOpenDrawing={setSelectedDrawingId} />
        )}

        {view === 'flat' && (
        <>
        <div className="space-y-2">
          <div className="chip-row items-center">
          <Listbox aria-label="Workflow status"
            value={filters.workflowStatus ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, workflowStatus: (e.target.value || undefined) as SiteDrawingWorkflowStatus | undefined }))}
            className="field-input w-auto text-xs !py-2"
          >
            <option value="">All statuses</option>
            {[...SITE_DRAWING_SELECTABLE_STATUSES, 'SUPERSEDED' as const].map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
          </Listbox>
          {isDrawings && (
            <Listbox aria-label="Engineering review" value={filters.edar ?? ''} onChange={(e) => setFilters((f) => ({ ...f, edar: (e.target.value || undefined) as EdarRegisterFilter | undefined }))} className="field-input w-auto text-xs !py-2">
              <option value="">All engineering review states</option>
              {EDAR_REGISTER_FILTERS.map((k) => <option key={k} value={k}>{EDAR_REGISTER_FILTER_LABELS[k]}</option>)}
            </Listbox>
          )}
          {!isDrawings && (
            <Listbox aria-label="Contractor" value={filters.contractorId ?? ''} onChange={(e) => setFilters((f) => ({ ...f, contractorId: e.target.value }))} className="field-input w-auto text-xs !py-2">
              <option value="">All contractors</option>
              {(contractorsQuery.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? '' : ' (deactivated)'}</option>)}
            </Listbox>
          )}
          {isDrawings && (<>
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
          </>)}
          {hasActiveFilters && (
            <button onClick={() => { setSearchInput(''); setFilters(EMPTY_FILTERS); }} className="btn-ghost !px-2 !py-2">
              Reset filters
            </button>
          )}
          </div>
        </div>

        {listQuery.isLoading && <div className="panel tick-frame p-10 text-center text-sm text-ink-500">Loading {noun.many}…</div>}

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
                <span className="text-sm font-medium mr-auto">{selectedIds.size} selected</span>
                {can.approve && <><span className="text-xs text-ink-500">{isDrawings ? 'Consultant status:' : 'Set status:'}</span>
                <Listbox aria-label="Set status for selected drawings"
                  value=""
                  disabled={bulkStatusMutation.isPending}
                  onChange={async (e) => {
                    const status = e.target.value as SiteDrawingWorkflowStatus;
                    if (!status) return;
                    if (await confirmDialog(`Set ${selectedIds.size} selected ${noun.one}(s) to "${WORKFLOW_STATUS_LABELS[status]}"?`)) {
                      bulkStatusMutation.mutate(status);
                    }
                  }}
                  className="field-input w-auto text-xs !py-2"
                >
                  <option value="" hidden>{bulkStatusMutation.isPending ? 'Updating…' : 'Choose a status…'}</option>
                  {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
                </Listbox></>}
                {isDrawings && canReviewEdar && (
                  <>
                    <span className="text-xs text-ink-500">M4 engineering:</span>
                    <Listbox aria-label="Engineering review decision for selected drawings" value="" disabled={edarBulkMutation.isPending || selectedIds.size > 200}
                      onChange={async (e) => {
                        const action = e.target.value as EdarBulkAction;
                        if (!action) return;
                        const n = selectedIds.size;
                        if (action === 'hold') {
                          const reason = await textDialog({ title: `Place ${n} drawing(s) on hold?`, message: 'The review pauses until the clarification arrives.', confirmLabel: 'Place on hold', input: { label: 'Reason', required: true } });
                          if (reason) edarBulkMutation.mutate({ action, reason });
                          return;
                        }
                        const message = action === 'release'
                          ? `Release ${n} drawing(s) for construction? The Construction Team will be able to download each one with the green M4 ENGINEERING RELEASED stamp. Drawings with open actions, on hold or not Code A/B are left as they are.`
                          : action === 'start' ? `Start the engineering review of ${n} drawing(s)?` : `Resume the review of ${n} drawing(s)?`;
                        if (await confirmDialog({ message, confirmLabel: action === 'release' ? 'Release for construction' : 'Confirm' })) edarBulkMutation.mutate({ action });
                      }}
                      className="field-input w-auto text-xs !py-2"
                    >
                      <option value="" hidden>{edarBulkMutation.isPending ? 'Updating…' : 'Choose a decision…'}</option>
                      <option value="start">Start review</option>
                      <option value="release">Accept and release for construction</option>
                      <option value="hold">Place on hold</option>
                      <option value="resume">Resume review</option>
                    </Listbox>
                  </>
                )}
                {isDrawings && can.add && (
                  <button type="button" onClick={() => setSubmitIds([...selectedIds])} className="btn-secondary !px-4 !py-2 text-sm" disabled={selectedIds.size > 200}>
                    Submit with consultant comments
                  </button>
                )}
                {canBulkDownload && (
                  <AnimatedButton animation={aDownload} interaction="hover"
                    onClick={() => bulkDownloadMutation.mutate()}
                    disabled={bulkDownloadMutation.isPending || selectedIds.size > 25}
                    title={selectedIds.size > 25 ? `Select at most 25 ${noun.many} per download` : `Download the current revision of each selected ${noun.one} as one ZIP of stamped PDFs`}
                    className="btn-secondary !px-4 !py-2 text-sm"
                  >
                    {bulkDownloadMutation.isPending ? 'Preparing ZIP…' : 'Download PDFs (ZIP)'}
                  </AnimatedButton>
                )}
                {can.delete && (
                <AnimatedButton animation={aTrash} interaction="hover"
                  onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} ${noun.one}(s) and their entire revision history? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
                  disabled={bulkDeleteMutation.isPending}
                  className="btn-danger !px-4 !py-2 text-sm"
                >
                  {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
                </AnimatedButton>
                )}
                {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
                {bulkDownloadError && <span className="text-xs text-danger">{bulkDownloadError}</span>}
                {bulkStatusMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkStatusMutation.error)}</span>}
                {edarBulkMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(edarBulkMutation.error)}</span>}
              </div>
            )}
            {edarBulkSummary && <p role="status" className="text-xs text-ink-300 px-2">{edarBulkSummary}</p>}
            {/* Phones: selecting rows for a bulk change is one tap here, not hidden under More. */}
            {canSelect && view === 'flat' && drawings.length > 0 && (
              <div className="md:hidden flex justify-end">
                <button type="button" className="btn-secondary !px-4 !py-2 text-sm" onClick={() => { setMobileSelecting(!mobileSelecting); setSelectedIds(new Set()); }}>
                  {mobileSelecting ? 'Done selecting' : `Select ${noun.many}`}
                </button>
              </div>
            )}

            <DataGrid<SiteDrawingWithCurrentRevision>
              // Each category keeps its own column layout; Site Drawings keep the saved one.
              id={isDrawings ? 'site-drawings' : `documents-${category.toLowerCase()}`}
              label={isDrawings ? 'Drawings' : rule.label}
              rows={drawings}
              getRowId={(d) => d.id}
              onRowClick={(d) => setSelectedDrawingId(d.id)}
              rowFlagged={(d) => needsApprovalWarning(d.currentWorkflowStatus)}
              selection={canSelect ? { selectedIds, onChange: setSelectedIds } : undefined}
              // Search runs on the server, across the whole register; the
              // full register's Excel export sits under More.
              search={{ value: searchInput, onChange: setSearchInput, placeholder: isDrawings ? 'Search drawing number, title…' : 'Search document number, title…' }}
              exportable={false}
              emptyMessage={hasActiveFilters || disciplineTab
                ? `No ${noun.many} match the current filters.`
                : isDrawings ? 'No drawings registered yet.' : `No ${rule.label.toLowerCase()} uploaded yet.${can.add ? ' Use Upload document to add the first one.' : ''}`}
              columns={drawingColumns}
              mobileRow={(d, { selected, toggle }) => {
                const f = drawingRegisterFields(d);
                const m4 = isDrawings ? (d.edar?.m4ReleaseStatus ?? d.currentRevision?.m4ReleaseStatus ?? null) : null;
                return (
                  <RegisterRow
                    code={f.code} codeLabel={f.codeLabel} tone={f.tone} meta={f.meta}
                    number={d.drawingNumber} title={d.drawingTitle} onOpen={() => setSelectedDrawingId(d.id)}
                    badge={m4 ? <M4ReleaseBadge status={m4} short /> : undefined}
                    selection={mobileSelecting ? { checked: selected, label: `Select ${noun.one} ${d.drawingNumber}`, onToggle: toggle } : undefined}
                  />
                );
              }}
            />

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-ink-500 px-2">
                <span>Page {page} of {totalPages} · {total} {total === 1 ? noun.one : noun.many}</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Previous</button>
                  <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page === totalPages} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
        </>
        )}
      </div>

      {panel === 'register' && can.add && <RegisterSiteDrawingModal open onClose={() => closePanel('register')} projectId={projectId} documentCategory={category} disciplineTab={disciplineTab} party={party ?? 'main_contractor'} />}
      {panel === 'import' && (
        <ImportDrawingsModal
          open
          onClose={() => closePanel('import')}
          projectId={projectId}
          documentCategory={category}
          disciplineTab={disciplineTab}
          onCreated={() => setPanel('activity')}
        />
      )}
      {panel === 'activity' && (
        <ImportActivityModal open onClose={() => closePanel('activity')} projectId={projectId} initialTab="batches" />
      )}
      {panel === 'orgMappings' && <OrgMappingsModal open onClose={() => closePanel('orgMappings')} projectId={projectId} />}
      {submitIds && (
        <SubmitForReviewModal
          open onClose={() => setSubmitIds(null)} projectId={projectId}
          drawings={submitIds.map((id) => { const d = drawings.find((x) => x.id === id); return { id, drawingNumber: d?.drawingNumber ?? id, revisionNumber: d?.currentRevision?.revisionNumber }; })}
          onSubmitted={() => { setSelectedIds(new Set()); setMobileSelecting(false); }}
        />
      )}
      {selectedDrawingId && <SiteDrawingDetailDrawer projectId={projectId} drawingId={selectedDrawingId} onClose={() => setSelectedDrawingId(null)} />}
    </>
  );
}
