import axios from 'axios';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiDelete } from './client';

export interface LibraryCategory { id: string; slug: string; name: string; sortOrder: number; isSystem: boolean; documentCount: number }
export interface LibraryDocument {
  id: string; title: string; description: string | null; tags: string[]; categoryId: string | null; categoryName: string | null;
  originalFilename: string; mimeType: string; sizeBytes: string | number; currentVersion: number;
  createdAt: string; updatedAt: string; deletedAt: string | null; uploadedByName: string | null;
}
export interface LibraryVersion { versionNo: number; originalFilename: string; mimeType: string; sizeBytes: string | number; createdAt: string }
export interface LibraryHistoryEntry { action: string; userName: string | null; changes: unknown; metadata: unknown; occurredAt: string }
export interface LibraryUsage { documents: number; deletedDocuments: number; bytesUsed: number; maxFileBytes: number }

export interface LibraryQuery { search?: string; categoryId?: string; tag?: string; page?: number; perPage?: number; includeDeleted?: boolean }

export const listLibraryCategories = () => apiGet<LibraryCategory[]>('/library/categories');
export const createLibraryCategory = (name: string) => apiPost<LibraryCategory>('/library/categories', { name });
export const getLibraryUsage = () => apiGet<LibraryUsage>('/library/usage');
export const listLibraryDocuments = (q: LibraryQuery) =>
  apiGetWithMeta<LibraryDocument[]>('/library/documents', { params: { ...q, includeDeleted: q.includeDeleted ? 'true' : undefined } });
export const getLibraryDocument = (id: string) => apiGet<LibraryDocument & { versions: LibraryVersion[] }>(`/library/documents/${id}`);
export const getLibraryHistory = (id: string) => apiGet<LibraryHistoryEntry[]>(`/library/documents/${id}/history`);
export const updateLibraryDocument = (id: string, body: { title?: string; description?: string; categoryId?: string; tags?: string[] }) =>
  apiPatch<LibraryDocument>(`/library/documents/${id}`, body);
export const deleteLibraryDocument = (id: string) => apiDelete<{ id: string }>(`/library/documents/${id}`);
export const restoreLibraryDocument = (id: string) => apiPost<{ id: string }>(`/library/documents/${id}/restore`);
export const eraseLibraryDocument = (id: string) => apiDelete<{ id: string }>(`/library/documents/${id}/permanent`);

// Opens the short-lived (2 minute) signed URL in the browser's download flow. The URL is fetched fresh per click and
// never stored; the server serves it as an attachment, so nothing is rendered or executed from our origin.
export async function downloadLibraryDocument(id: string, version?: number): Promise<void> {
  const { url } = await getLibraryDocumentUrl(id, version);
  window.location.assign(url);
}

// Same short-lived signed URL, for the in-app viewer: the bytes are fetched and handed to a parser/renderer
// (pdf.js, docx-preview, exceljs, dxf-viewer), never navigated to, so the attachment disposition still holds.
export function getLibraryDocumentUrl(id: string, version?: number) {
  return apiGet<{ url: string; filename: string }>(`/library/documents/${id}/download-url`, { params: version ? { version } : undefined });
}

interface UploadUrl { uploadUrl: string; storageKey: string; contentType: string; maxSizeBytes: number }

/** upload-url → PUT to a temporary key → register (the server validates, then promotes it to its final key). */
async function putToTemporaryKey(file: File, onProgress?: (pct: number) => void): Promise<{ storageKey: string; contentType: string }> {
  const declared = file.type || 'application/octet-stream';
  const u = await apiPost<UploadUrl>('/library/upload-url', { filename: file.name, contentType: declared, declaredSizeBytes: file.size });
  await axios.put(u.uploadUrl, file, {
    headers: { 'Content-Type': u.contentType },
    onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
  });
  return { storageKey: u.storageKey, contentType: u.contentType };
}

export async function uploadLibraryDocument(
  file: File,
  meta: { title: string; description?: string; categoryId?: string; tags?: string[] },
  onProgress?: (pct: number) => void,
) {
  const { storageKey, contentType } = await putToTemporaryKey(file, onProgress);
  return apiPost<LibraryDocument>('/library/documents', { ...meta, storageKey, originalFilename: file.name, contentType });
}

export async function uploadLibraryVersion(id: string, file: File, onProgress?: (pct: number) => void) {
  const { storageKey, contentType } = await putToTemporaryKey(file, onProgress);
  return apiPost<{ documentId: string; version: number }>(`/library/documents/${id}/versions`, { storageKey, originalFilename: file.name, contentType });
}
