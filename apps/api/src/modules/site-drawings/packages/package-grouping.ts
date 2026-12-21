import {
  naturalSorted, rollUpPackageStatus, SITE_DRAWING_UNGROUPED_PACKAGE_KEY,
  type SiteDrawingPackageSummary, type SiteDrawingWorkflowStatus,
} from '@engineeringos/types';
import type { LogicalDrawing } from '../logical-register';

// Pure grouping rules for the package view (no database, no side effects), so they can be tested exhaustively.
//
// A package is one upload (import batch). A drawing belongs to the package of its FIRST revision's import batch
// (the revision that created the drawing record). Anything else (a drawing created by hand or by a sync, or one
// whose first revision has no batch) is "ungrouped". A later revision arriving in another upload never moves a
// drawing, and two uploads never merge: the key is the batch id, nothing else.

export interface BatchInfo {
  id: string;
  originalFilename: string;
  createdAt: Date;
  sourceSystem: string;
  status: string;
  uploaderName: string | null;
  fileCount?: number; createdCount?: number; revisionCount?: number; skippedCount?: number; errorCount?: number;
}
export interface PackageMeta { name: string | null; categoryId: string | null; categoryName: string | null; categoryGroup: string | null }

export interface PackageGroup {
  key: string;
  batch: BatchInfo | null;
  meta: PackageMeta | null;
  drawings: LogicalDrawing[];
}

export function packageKeyFor(
  drawingId: string, originBatchByDrawing: ReadonlyMap<string, string | null>, knownBatchIds: ReadonlySet<string>,
): string {
  const batchId = originBatchByDrawing.get(drawingId);
  return batchId && knownBatchIds.has(batchId) ? batchId : SITE_DRAWING_UNGROUPED_PACKAGE_KEY;
}

export function defaultPackageName(originalFilename: string): string {
  const base = originalFilename.replace(/\.(zip|rar|pdf)$/i, '').trim();
  return base || originalFilename;
}

export function buildPackageGroups(
  groups: LogicalDrawing[], originBatchByDrawing: ReadonlyMap<string, string | null>,
  batches: BatchInfo[], metaByBatch: ReadonlyMap<string, PackageMeta>,
): PackageGroup[] {
  const batchById = new Map(batches.map((b) => [b.id, b]));
  const known = new Set(batchById.keys());
  const byKey = new Map<string, PackageGroup>();
  for (const b of batches) byKey.set(b.id, { key: b.id, batch: b, meta: metaByBatch.get(b.id) ?? null, drawings: [] });
  for (const g of groups) {
    const key = packageKeyFor(g.representative.id, originBatchByDrawing, known);
    let pkg = byKey.get(key);
    if (!pkg) { pkg = { key, batch: null, meta: null, drawings: [] }; byKey.set(key, pkg); }
    pkg.drawings.push(g);
  }
  return [...byKey.values()];
}

export interface PackageViewFilters {
  search?: string;
  discipline?: string;
  workflowStatus?: string;
  revision?: string;
  uploadedFrom?: string; // yyyy-mm-dd, inclusive
  uploadedTo?: string;   // yyyy-mm-dd, inclusive
  categoryId?: string;
}

export function packageDisplayName(pkg: PackageGroup): string {
  if (pkg.meta?.name) return pkg.meta.name;
  if (pkg.batch) return defaultPackageName(pkg.batch.originalFilename);
  return 'Not from an upload (manual or synced)';
}

function packageDate(pkg: PackageGroup): Date | null {
  return pkg.batch?.createdAt ?? (pkg.drawings.length ? new Date(Math.min(...pkg.drawings.map((d) => d.firstCreatedAt.getTime()))) : null);
}

function dayOf(d: Date): string { return new Date(d).toISOString().slice(0, 10); }

// Which of a package's drawings match the filters. A package-level match (its name or category matches the
// search text) matches ALL its drawings for the search part, so searching "columns" finds the Columns package.
export function matchingDrawings(pkg: PackageGroup, f: PackageViewFilters): LogicalDrawing[] {
  if (f.categoryId && pkg.meta?.categoryId !== f.categoryId) return [];
  const date = packageDate(pkg);
  if ((f.uploadedFrom || f.uploadedTo) && !date) return [];
  if (date) {
    const day = dayOf(date);
    if (f.uploadedFrom && day < f.uploadedFrom) return [];
    if (f.uploadedTo && day > f.uploadedTo) return [];
  }
  const q = f.search?.trim().toLowerCase();
  const packageTextMatch = q
    ? [packageDisplayName(pkg), pkg.meta?.categoryName ?? '', pkg.meta?.categoryGroup ?? ''].some((t) => t.toLowerCase().includes(q))
    : false;
  return pkg.drawings.filter((g) => {
    const r = g.representative;
    if (q && !(packageTextMatch || g.searchMatch || r.drawingNumber.toLowerCase().includes(q) || (r.discipline ?? '').toLowerCase().includes(q))) return false;
    if (f.discipline && r.discipline !== f.discipline) return false;
    if (f.workflowStatus && r.currentWorkflowStatus !== f.workflowStatus) return false;
    if (f.revision && (r.currentRevisionLabel ?? '').toLowerCase() !== f.revision.trim().toLowerCase()) return false;
    return true;
  });
}

export function hasActiveFilters(f: PackageViewFilters): boolean {
  return Boolean(f.search?.trim() || f.discipline || f.workflowStatus || f.revision || f.uploadedFrom || f.uploadedTo || f.categoryId);
}

export function summarisePackage(pkg: PackageGroup, matched: LogicalDrawing[]): SiteDrawingPackageSummary {
  // The roll-up is computed from EVERY drawing in the package, never from the filtered subset, so a filter can
  // not make a Mixed package look uniform.
  const statusCounts: Partial<Record<SiteDrawingWorkflowStatus, number>> = {};
  for (const g of pkg.drawings) {
    const s = g.representative.currentWorkflowStatus as SiteDrawingWorkflowStatus;
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }
  const disciplines = naturalSorted(new Set(pkg.drawings.map((g) => g.representative.discipline).filter((x): x is string => Boolean(x))));
  const date = packageDate(pkg);
  return {
    key: pkg.key,
    importBatchId: pkg.batch?.id,
    name: packageDisplayName(pkg),
    nameIsDefault: !pkg.meta?.name,
    categoryId: pkg.meta?.categoryId ?? undefined,
    categoryName: pkg.meta?.categoryName ?? undefined,
    categoryGroup: pkg.meta?.categoryGroup ?? undefined,
    drawingCount: pkg.drawings.length,
    matchedCount: matched.length,
    uploadedByName: pkg.batch?.uploaderName ?? undefined,
    uploadedAt: date ? date.toISOString() : undefined,
    sourceSystem: pkg.batch?.sourceSystem,
    batchStatus: pkg.batch?.status,
    batchCounts: pkg.batch ? {
      fileCount: pkg.batch.fileCount ?? 0, createdCount: pkg.batch.createdCount ?? 0, revisionCount: pkg.batch.revisionCount ?? 0,
      skippedCount: pkg.batch.skippedCount ?? 0, errorCount: pkg.batch.errorCount ?? 0,
    } : undefined,
    disciplines,
    overallStatus: rollUpPackageStatus(statusCounts),
    statusCounts,
  };
}

// Newest upload first; the "ungrouped" bucket last.
export function sortPackages(list: SiteDrawingPackageSummary[]): SiteDrawingPackageSummary[] {
  return [...list].sort((a, b) => {
    if (a.key === SITE_DRAWING_UNGROUPED_PACKAGE_KEY) return 1;
    if (b.key === SITE_DRAWING_UNGROUPED_PACKAGE_KEY) return -1;
    return (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? '') || a.key.localeCompare(b.key);
  });
}
