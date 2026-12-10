import axios from 'axios';
import { apiGet, apiPost, apiPatch, apiDelete } from './api';

export interface VaultFolder { id: string; name: string; createdAt: string; fileCount: number }
export interface VaultFile { id: string; name: string; originalFilename: string; mimeType: string; sizeBytes: string | number; notes: string | null; createdAt: string; updatedAt: string }
export interface VaultBrowse { breadcrumbs: { id: string; name: string }[]; folders: VaultFolder[]; files: VaultFile[] }
export interface VaultUsage { files: number; folders: number; bytesUsed: number; quotaBytes: number; quotaRemainingBytes: number | null; maxFileBytes: number; provider: string }
export interface VaultAuditEntry { id: number; userEmail: string | null; action: string; resourceType: string; resourceLabel: string | null; metadata: unknown; occurredAt: string }
export interface VaultFolderPath { id: string; parentId: string | null; name: string; path: string }

export const getVaultUsage = () => apiGet<VaultUsage>('/vault/usage');
export const browseVault = (folderId?: string) => apiGet<VaultBrowse>('/vault/browse', { params: folderId ? { folderId } : undefined });
export const listVaultFolders = () => apiGet<VaultFolderPath[]>('/vault/folders');
export const getVaultAudit = () => apiGet<VaultAuditEntry[]>('/vault/audit');
export const createVaultFolder = (name: string, parentId?: string) => apiPost<VaultFolder>('/vault/folders', { name, parentId });
export const updateVaultFolder = (id: string, body: { name?: string; parentId?: string | null }) => apiPatch<VaultFolder>(`/vault/folders/${id}`, body);
export const deleteVaultFolder = (id: string) => apiDelete<{ id: string }>(`/vault/folders/${id}`);
export const updateVaultFile = (id: string, body: { name?: string; notes?: string; folderId?: string | null }) => apiPatch<VaultFile>(`/vault/files/${id}`, body);
export const deleteVaultFile = (id: string) => apiDelete<{ id: string }>(`/vault/files/${id}`);

export async function downloadVaultFile(id: string): Promise<void> {
  const { url } = await getVaultFileUrl(id);
  window.location.assign(url);
}

// Same short-lived signed URL, for the owner's in-app viewer (bytes go to a renderer, never navigated to).
export function getVaultFileUrl(id: string) {
  return apiGet<{ url: string; filename: string }>(`/vault/files/${id}/download-url`);
}

export async function uploadVaultFile(file: File, folderId: string | undefined, onProgress?: (pct: number) => void) {
  const u = await apiPost<{ uploadUrl: string; storageKey: string; contentType: string }>('/vault/upload-url', { filename: file.name, declaredSizeBytes: file.size });
  await axios.put(u.uploadUrl, file, {
    headers: { 'Content-Type': u.contentType },
    onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
    maxBodyLength: Infinity, maxContentLength: Infinity,
  });
  return apiPost<VaultFile>('/vault/files', { storageKey: u.storageKey, originalFilename: file.name, folderId });
}

export function formatBytes(n: number | string): string {
  const b = Number(n);
  if (!Number.isFinite(b) || b < 0) return '—';
  if (b < 1024) return `${b} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b / 1024; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
