import axios from 'axios';
import { apiGetWithMeta, apiGet, apiPost, apiPut, apiDownload, exportWarnings } from './client';
import type {
  SiteDrawingPackageSummary, SiteDrawingPackageCategory, SiteDrawingWithCurrentRevision,
  SiteDrawingWorkflowStatus, SiteDrawingBulkStatusMode, SiteDrawingBulkStatusResult,
} from '@engineeringos/types';
export type { SiteDrawingPackageSummary, SiteDrawingPackageCategory, SiteDrawingPackageStatus } from '@engineeringos/types';

// Package view of the Site Drawing Hub: one package per upload. Read-only apart from the optional name/category.
const base = (projectId: string) => `/projects/${projectId}/site-drawing-packages`;

export interface PackageFilters {
  search?: string; discipline?: string; workflowStatus?: string; revision?: string;
  uploadedFrom?: string; uploadedTo?: string; categoryId?: string;
}
const clean = (f: PackageFilters) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== ''));

export async function listSiteDrawingPackages(projectId: string, filters: PackageFilters, page: number, perPage: number) {
  const r = await apiGetWithMeta<SiteDrawingPackageSummary[]>(base(projectId), { params: { ...clean(filters), page, perPage } });
  const meta = (r.meta ?? {}) as { total?: number; metadataAvailable?: boolean };
  return { packages: r.data, total: meta.total ?? r.data.length, metadataAvailable: meta.metadataAvailable === true };
}

export async function listPackageDrawings(projectId: string, key: string, filters: PackageFilters, page: number, perPage: number) {
  const r = await apiGetWithMeta<SiteDrawingWithCurrentRevision[]>(`${base(projectId)}/${key}/drawings`, { params: { ...clean(filters), page, perPage } });
  const meta = (r.meta ?? {}) as { total?: number };
  return { drawings: r.data, total: meta.total ?? r.data.length };
}

export const listPackageCategories = (projectId: string) => apiGet<SiteDrawingPackageCategory[]>(`${base(projectId)}/categories`);
export const createPackageCategory = (projectId: string, name: string, groupName?: string) =>
  apiPost<SiteDrawingPackageCategory>(`${base(projectId)}/categories`, { name, groupName });
export const setPackageDetails = (projectId: string, batchId: string, input: { name?: string | null; categoryId?: string | null }) =>
  apiPut<{ name: string | null; categoryId: string | null }>(`${base(projectId)}/by-batch/${batchId}`, input);

// Safe bulk status (atomic, validated per drawing, audited per drawing). Preview writes nothing.
export interface BulkStatusRequest {
  drawingIds?: string[]; packageKeys?: string[]; workflowStatus: SiteDrawingWorkflowStatus;
  mode?: SiteDrawingBulkStatusMode; reason?: string;
}
const bulkBase = (projectId: string) => `/projects/${projectId}/site-drawing-bulk-status`;
export const previewBulkStatus = (projectId: string, body: BulkStatusRequest) =>
  apiPost<SiteDrawingBulkStatusResult>(`${bulkBase(projectId)}/preview`, body);
export const applyBulkStatus = (projectId: string, body: BulkStatusRequest) =>
  apiPost<SiteDrawingBulkStatusResult>(`${bulkBase(projectId)}/apply`, body);

// The whole package as one merged PDF (contents page + every drawing's stamped copy), built on the server.
// Returns the drawings the server left out, if any. A refusal arrives as a Blob, so its message is read here.
export async function downloadMergedPackagePdf(projectId: string, key: string, packageName: string): Promise<string[]> {
  const safe = packageName.replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'drawing-package';
  try {
    const headers = await apiDownload(`${base(projectId)}/${key}/merged-pdf`, `${safe}_${new Date().toISOString().slice(0, 10)}.pdf`);
    return exportWarnings(headers);
  } catch (err) {
    const data: unknown = axios.isAxiosError(err) ? err.response?.data : undefined;
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text()) as { error?: { message?: string }; message?: string };
        const message = parsed.error?.message ?? parsed.message;
        if (message) throw new Error(message);
      } catch (inner) {
        if (inner instanceof Error && !(inner instanceof SyntaxError)) throw inner;
      }
    }
    throw err;
  }
}
