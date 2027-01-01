import { useCallback, useEffect, useState } from 'react';
import { usePage } from '../../lib/hooks/use-page';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { canDownloadDrawingPdfByRole, emptyPackageReason, type SiteDrawingPackageSummary, type SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { useDocumentPermissions } from '../../lib/hooks/use-document-permissions';
import { useAuthStore } from '../../store/auth.store';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aDownload from 'react-useanimations/lib/download';
import { SITE_DRAWING_SELECTABLE_STATUSES } from '../../lib/api/site-drawings.api';
import {
  listSiteDrawingPackages, listPackageDrawings, listPackageCategories, createPackageCategory, setPackageDetails, downloadMergedPackagePdf, type PackageFilters,
} from '../../lib/api/site-drawing-packages.api';
import { apiErrorMessage } from '../../lib/api/client';
import { StatusBadge } from '../ui/Badge';
import { Listbox } from '../ui/Listbox';
import { Modal } from '../ui/Modal';
import { BulkStatusDialog } from './BulkStatusDialog';
import { WORKFLOW_STATUS_LABELS, WORKFLOW_STATUS_TONE, drawingRegisterFields, formatDate } from './siteDrawingDisplay';
import { CodeBadge, RegisterRow } from '../ui/Register';

const PACKAGES_PER_PAGE = 15;
const DRAWINGS_PER_PAGE = 100;

// One line saying exactly which statuses a package holds, e.g. "2 × Code B – Approved with Comments · 1 × Code UR".
// Never replaced by the overall badge: a package-level status must not conceal the individual ones.
export function statusBreakdown(counts: SiteDrawingPackageSummary['statusCounts']): string {
  return (Object.entries(counts) as [SiteDrawingWorkflowStatus, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${n} × ${WORKFLOW_STATUS_LABELS[s]}`)
    .join(' · ');
}

export function PackageStatusBadge({ pkg }: { pkg: Pick<SiteDrawingPackageSummary, 'overallStatus'> }) {
  if (pkg.overallStatus === 'MIXED') return <StatusBadge tone="warning" label="Mixed status" dot />;
  if (pkg.overallStatus === 'EMPTY') return <StatusBadge tone="neutral" label="No drawings yet" />;
  return <StatusBadge tone={WORKFLOW_STATUS_TONE[pkg.overallStatus]} label={WORKFLOW_STATUS_LABELS[pkg.overallStatus]} dot />;
}

// The package's one status as a short code; "Mixed" when its drawings differ.
function PackageCodeBadge({ pkg }: { pkg: Pick<SiteDrawingPackageSummary, 'overallStatus'> }) {
  if (pkg.overallStatus === 'MIXED') return <CodeBadge code="Mix" label="Mixed status" tone="warning" dense />;
  if (pkg.overallStatus === 'EMPTY') return <CodeBadge code="–" label="No drawings yet" tone="neutral" dense />;
  const f = drawingRegisterFields({ currentWorkflowStatus: pkg.overallStatus as SiteDrawingWorkflowStatus });
  return <CodeBadge code={f.code} label={f.codeLabel} tone={f.tone} dense />;
}

export function SiteDrawingPackageView({
  projectId, disciplines, onOpenDrawing,
}: { projectId: string; disciplines: string[]; onOpenDrawing: (drawingId: string) => void }) {
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState<PackageFilters>({});
  // Back to page 1 when the filters change (during render, so the stale page is never fetched).
  const [page, setPage] = usePage([filters]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<SiteDrawingPackageSummary | null>(null);
  // Selection for the bulk status change: drawings picked one by one, and whole packages (all their drawings,
  // including ones on other pages of the package).
  const [selDrawings, setSelDrawings] = useState<Set<string>>(new Set());
  const [selPackages, setSelPackages] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ drawingIds: string[]; packageKeys: string[]; status: SiteDrawingWorkflowStatus } | null>(null);
  const flip = <T,>(set: Set<T>, v: T) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const clearSelection = useCallback(() => { setSelDrawings(new Set()); setSelPackages(new Set()); }, []);
  // The merged package PDF: same people as the drawing "Download PDF" button. The server checks again, and for the
  // Construction Team it keeps only drawings M4 Engineering has released (EDAR), each with its green stamp; the rest are listed as left out.
  const user = useAuthStore((st) => st.user);
  const canDownload = Boolean(user && canDownloadDrawingPdfByRole(user.companyRole));

  useEffect(() => {
    // Keep the same filters object when the search text hasn't changed: a new
    // one 300 ms after the page opens changed every query key, reloaded the
    // packages and closed a package someone had just opened (it then stayed on
    // "Loading drawings…").
    const t = setTimeout(() => setFilters((f) => ((f.search ?? '') === searchInput ? f : { ...f, search: searchInput })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const list = useQuery({
    queryKey: siteDrawingKeys.packages(projectId, filters, page),
    queryFn: () => listSiteDrawingPackages(projectId, filters, page, PACKAGES_PER_PAGE),
  });
  const categories = useQuery({ queryKey: siteDrawingKeys.packageCategories(projectId), queryFn: () => listPackageCategories(projectId) });

  const packages = list.data?.packages ?? [];
  const total = list.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PACKAGES_PER_PAGE));
  const filtered = Boolean(Object.values(filters).some((v) => v));
  const can = useDocumentPermissions(projectId);
  const canEditDetails = can.edit && list.data?.metadataAvailable === true;

  const toggle = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const set = (patch: PackageFilters) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <div className="space-y-4" data-testid="package-view">
      {(selDrawings.size > 0 || selPackages.size > 0) && (
        <div className="flex items-center gap-2 tick-frame panel px-4 py-2 flex-wrap" data-testid="package-bulk-bar">
          <span className="text-sm font-medium">
            {[selPackages.size > 0 ? `${selPackages.size} package${selPackages.size === 1 ? '' : 's'}` : '', selDrawings.size > 0 ? `${selDrawings.size} drawing${selDrawings.size === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + ')} selected
          </span>
          <span className="text-xs text-ink-500 ml-auto">Set status:</span>
          <Listbox aria-label="Set status for selected packages and drawings" value="" className="field-input w-auto text-xs !py-2"
            onChange={(e) => {
              const status = e.target.value as SiteDrawingWorkflowStatus;
              if (status) setBulk({ drawingIds: [...selDrawings], packageKeys: [...selPackages], status });
            }}>
            <option value="" hidden>Choose a status…</option>
            {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
          </Listbox>
          <button onClick={clearSelection} className="btn-ghost !px-2 !py-2">Clear</button>
        </div>
      )}

      <div className="space-y-2">
        <input
          type="search" placeholder="Search drawing number, title, package…" aria-label="Search packages and drawings" value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)} className="field-input w-full text-sm"
        />
        <div className="chip-row items-center">
        <Listbox aria-label="Package discipline" value={filters.discipline ?? ''} onChange={(e) => set({ discipline: e.target.value })} className="field-input w-auto text-xs !py-2">
          <option value="">All disciplines</option>
          {disciplines.map((d) => <option key={d} value={d}>{d}</option>)}
        </Listbox>
        <Listbox aria-label="Package status" value={filters.workflowStatus ?? ''} onChange={(e) => set({ workflowStatus: e.target.value })} className="field-input w-auto text-xs !py-2">
          <option value="">All statuses</option>
          {[...SITE_DRAWING_SELECTABLE_STATUSES, 'SUPERSEDED' as const].map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
        </Listbox>
        {(categories.data?.length ?? 0) > 0 && (
          <Listbox aria-label="Package category" value={filters.categoryId ?? ''} onChange={(e) => set({ categoryId: e.target.value })} className="field-input w-auto text-xs !py-2">
            <option value="">All categories</option>
            {categories.data!.map((c) => <option key={c.id} value={c.id}>{c.groupName} · {c.name}</option>)}
          </Listbox>
        )}
        <input
          type="text" placeholder="Revision" aria-label="Revision" value={filters.revision ?? ''}
          onChange={(e) => set({ revision: e.target.value })} className="field-input w-24 text-xs !py-2"
        />
        <label className="flex items-center gap-2 text-xs text-ink-500">Uploaded from
          <input type="date" aria-label="Uploaded from" value={filters.uploadedFrom ?? ''} onChange={(e) => set({ uploadedFrom: e.target.value })} className="field-input w-auto text-xs !py-2" />
        </label>
        <label className="flex items-center gap-2 text-xs text-ink-500">to
          <input type="date" aria-label="Uploaded to" value={filters.uploadedTo ?? ''} onChange={(e) => set({ uploadedTo: e.target.value })} className="field-input w-auto text-xs !py-2" />
        </label>
        {filtered && (
          <button onClick={() => { setSearchInput(''); setFilters({}); }} className="btn-ghost !px-2 !py-2">Reset filters</button>
        )}
        </div>
      </div>

      {list.isLoading && <div className="panel tick-frame p-10 text-center text-sm text-ink-500">Loading packages…</div>}
      {list.isError && (
        <div className="panel tick-frame p-10 text-center space-y-2">
          <p className="text-sm text-danger">{apiErrorMessage(list.error)}</p>
          <button onClick={() => list.refetch()} className="btn-secondary !px-4 !py-2">Retry</button>
        </div>
      )}

      {!list.isLoading && !list.isError && (
        <>
          {packages.length === 0 && (
            <div className="panel tick-frame p-8 text-center text-sm text-ink-500">
              {filtered ? 'No package matches the current filters.' : 'No packages yet. Import a drawing package to create one; each upload becomes one package.'}
            </div>
          )}
          <div className="space-y-2">
            {packages.map((pkg) => (
              <PackageCard
                key={pkg.key} projectId={projectId} pkg={pkg} filters={filters} open={expanded.has(pkg.key)} onToggle={() => toggle(pkg.key)}
                onOpenDrawing={onOpenDrawing} onEdit={canEditDetails && pkg.importBatchId ? () => setEditing(pkg) : undefined}
                packageSelected={selPackages.has(pkg.key)} onTogglePackage={() => setSelPackages((s) => flip(s, pkg.key))}
                selectedDrawings={selDrawings} onToggleDrawing={(id) => setSelDrawings((s) => flip(s, id))}
                canDownload={canDownload} canSelect={can.approve}
              />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-ink-500 px-2">
              <span>Page {page} of {totalPages} · {total} package{total === 1 ? '' : 's'}</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Previous</button>
                <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page === totalPages} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </>
      )}

      {bulk && <BulkStatusDialog projectId={projectId} {...bulk} onClose={() => setBulk(null)} onDone={clearSelection} />}
      {editing && <PackageDetailsDialog projectId={projectId} pkg={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PackageCard({
  projectId, pkg, filters, open, onToggle, onOpenDrawing, onEdit, packageSelected, onTogglePackage, selectedDrawings, onToggleDrawing, canDownload = false, canSelect,
}: {
  projectId: string; pkg: SiteDrawingPackageSummary; filters: PackageFilters; open: boolean;
  onToggle: () => void; onOpenDrawing: (id: string) => void; onEdit?: () => void;
  packageSelected: boolean; onTogglePackage: () => void; selectedDrawings: Set<string>; onToggleDrawing: (id: string) => void;
  canDownload?: boolean;
  /** Selecting only serves the bulk status change, so it needs the right to approve. */
  canSelect: boolean;
}) {
  // One tap: the server merges every drawing of the package into a single PDF and the browser saves it.
  const merged = useMutation({ mutationFn: () => downloadMergedPackagePdf(projectId, pkg.key, pkg.name) });
  const breakdown = statusBreakdown(pkg.statusCounts);
  const countLabel = pkg.matchedCount !== pkg.drawingCount
    ? `${pkg.matchedCount} of ${pkg.drawingCount} drawings match`
    : `${pkg.drawingCount} drawing${pkg.drawingCount === 1 ? '' : 's'}`;
  const panelId = `package-panel-${pkg.key}`;
  return (
    <section className="panel overflow-hidden" aria-label={`Package ${pkg.name}`}>
      {/* One compact header row per package (user test 19 Dec 2026: each
          package was a tall card with its status shown twice). The status
          breakdown appears only when the drawings differ. */}
      <div className="flex items-center gap-2 pl-4 pr-2 py-2">
        {canSelect && pkg.drawingCount > 0 && (
          <input
            type="checkbox" className="shrink-0" checked={packageSelected} onChange={onTogglePackage}
            aria-label={`Select all ${pkg.drawingCount} drawings in package ${pkg.name}`}
          />
        )}
        <button
          type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId}
          className="flex-1 min-w-0 flex items-center gap-2 md:gap-4 text-left py-2"
        >
          <PackageCodeBadge pkg={pkg} />
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-row md:text-sm font-semibold text-ink-100 break-words min-w-0">{pkg.name}</span>
              {pkg.categoryName && <span className="shrink-0"><StatusBadge tone="info" label={pkg.categoryName} /></span>}
            </span>
            <span className="flex items-center gap-2 text-row-meta md:text-xs text-ink-500 min-w-0 whitespace-nowrap overflow-hidden">
              <span className="shrink-0">{countLabel}</span>
              {pkg.disciplines.length > 0 && <span className="shrink-0">{pkg.disciplines.join(', ')}</span>}
              {pkg.uploadedAt && <span className="break-words">Uploaded {formatDate(pkg.uploadedAt)}{pkg.uploadedByName ? ` by ${pkg.uploadedByName}` : ''}</span>}
              {pkg.batchStatus && pkg.batchStatus !== 'COMPLETED' && <span className="shrink-0">Import {pkg.batchStatus.toLowerCase()}</span>}
            </span>
            {emptyPackageReason(pkg) && <span className="block text-xs text-ink-300" data-testid="empty-package-reason">{emptyPackageReason(pkg)}</span>}
            {pkg.overallStatus === 'MIXED' && breakdown && <span className="block text-xs text-ink-300 break-words" data-testid="status-breakdown">{breakdown}</span>}
          </span>
          <span aria-hidden="true" className={`text-ink-500 text-xs shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
        </button>
        {canDownload && pkg.drawingCount > 0 && (
          <AnimatedButton animation={aDownload} interaction="hover"
            onClick={() => merged.mutate()} disabled={merged.isPending}
            aria-label={`Download package ${pkg.name} as one PDF`}
            title={`Download all ${pkg.drawingCount} drawing${pkg.drawingCount === 1 ? '' : 's'} of this package as one merged PDF`}
            className="btn-secondary !px-2 !py-2 shrink-0 text-xs"
            data-testid="package-merged-pdf"
          >
            {merged.isPending ? 'Merging…' : 'PDF'}
          </AnimatedButton>
        )}
        {onEdit && <button type="button" onClick={onEdit} className="btn-ghost !px-2 !py-2 shrink-0 text-xs">Edit</button>}
      </div>
      {merged.isError && <p className="px-4 pb-2 text-xs text-danger" role="alert">{apiErrorMessage(merged.error)}</p>}
      {merged.isSuccess && merged.data.length > 0 && (
        <p className="px-4 pb-2 text-xs text-warn" role="status">
          Downloaded. Left out ({merged.data.length}), also listed on the PDF's first page: {merged.data.join('; ')}
        </p>
      )}
      {open && (
        <div id={panelId} className="border-t border-base-600">
          <PackageDrawings projectId={projectId} pkgKey={pkg.key} filters={filters} onOpenDrawing={onOpenDrawing} packageSelected={packageSelected} selectedDrawings={selectedDrawings} onToggleDrawing={canSelect ? onToggleDrawing : undefined} />
        </div>
      )}
    </section>
  );
}

function PackageDrawings({
  projectId, pkgKey, filters, onOpenDrawing, packageSelected, selectedDrawings, onToggleDrawing,
}: {
  projectId: string; pkgKey: string; filters: PackageFilters; onOpenDrawing: (id: string) => void;
  packageSelected: boolean; selectedDrawings: Set<string>; onToggleDrawing?: (id: string) => void;
}) {
  const [page, setPage] = usePage([filters]);
  const q = useQuery({
    queryKey: siteDrawingKeys.packageDrawings(projectId, pkgKey, filters, page),
    queryFn: () => listPackageDrawings(projectId, pkgKey, filters, page, DRAWINGS_PER_PAGE),
  });
  if (q.isLoading) return <div className="p-4 text-xs text-ink-500">Loading drawings…</div>;
  if (q.isError) return (
    <div className="p-4 space-y-2">
      <p className="text-xs text-danger">{apiErrorMessage(q.error)}</p>
      <button onClick={() => q.refetch()} className="btn-secondary !px-4 !py-2">Retry</button>
    </div>
  );
  const drawings = q.data?.drawings ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / DRAWINGS_PER_PAGE));
  if (drawings.length === 0) return <div className="p-4 text-xs text-ink-500">No drawings in this package match the current filters.</div>;
  return (
    <div>
      <ul className="divide-y divide-base-700/60" aria-label="Drawings in this package">
        {drawings.map((d) => {
          const f = drawingRegisterFields(d);
          return (
            <RegisterRow
              key={d.id} code={f.code} codeLabel={f.codeLabel} tone={f.tone} meta={f.meta}
              number={d.drawingNumber} title={d.drawingTitle} onOpen={() => onOpenDrawing(d.id)}
              selection={onToggleDrawing && {
                checked: packageSelected || selectedDrawings.has(d.id), disabled: packageSelected,
                onToggle: () => onToggleDrawing(d.id), label: `Select drawing ${d.drawingNumber}`,
                title: packageSelected ? 'Included because the whole package is selected' : undefined,
              }}
            />
          );
        })}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between text-xs text-ink-500 px-4 py-2 border-t border-base-700/60">
          <span>Page {page} of {pages} · {q.data?.total} drawings</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Previous</button>
            <button onClick={() => setPage(Math.min(pages, page + 1))} disabled={page === pages} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Next</button>
          </div>
        </div>
      )}
    </div>
  );
}

const NEW_CATEGORY = '__new__';

function PackageDetailsDialog({ projectId, pkg, onClose }: { projectId: string; pkg: SiteDrawingPackageSummary; onClose: () => void }) {
  const queryClient = useQueryClient();
  const categories = useQuery({ queryKey: siteDrawingKeys.packageCategories(projectId), queryFn: () => listPackageCategories(projectId) });
  const [name, setName] = useState(pkg.nameIsDefault ? '' : pkg.name);
  const [categoryId, setCategoryId] = useState(pkg.categoryId ?? '');
  const [newCategory, setNewCategory] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      let chosen: string | null = categoryId && categoryId !== NEW_CATEGORY ? categoryId : null;
      if (categoryId === NEW_CATEGORY && newCategory.trim()) chosen = (await createPackageCategory(projectId, newCategory.trim())).id;
      return setPackageDetails(projectId, pkg.importBatchId!, { name: name.trim() || null, categoryId: chosen });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.packages(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.packageCategories(projectId) });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} eyebrow="Site Drawing Hub" title="Package details">
      <div className="space-y-4">
        <p className="text-xs text-ink-500">Optional. These only label the package; the drawings, revisions and statuses inside it are not changed.</p>
        <div>
          <label className="field-label" htmlFor="pkg-name">Package name</label>
          <input id="pkg-name" className="field-input" value={name} maxLength={200} placeholder={pkg.nameIsDefault ? pkg.name : 'Uses the uploaded file name'} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="pkg-category">Category</label>
          <Listbox id="pkg-category" className="field-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">No category</option>
            {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.groupName} · {c.name}</option>)}
            <option value={NEW_CATEGORY}>Add a new category…</option>
          </Listbox>
          {categoryId === NEW_CATEGORY && (
            <input aria-label="New category name" className="field-input mt-2" value={newCategory} maxLength={120} placeholder="New category name" onChange={(e) => setNewCategory(e.target.value)} />
          )}
        </div>
        {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => save.mutate()} disabled={save.isPending || (categoryId === NEW_CATEGORY && !newCategory.trim())} className="btn-primary">
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
