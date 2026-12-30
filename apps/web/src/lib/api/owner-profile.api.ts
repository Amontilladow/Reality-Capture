import axios from 'axios';
import { API_BASE, apiDelete, apiGet, apiPost, apiPut } from './client';
import type { OwnerProfileAdminView, OwnerProfileContent, OwnerProfilePublicView } from '@engineeringos/types';

// Platform Owner profile (About the Developer). The /platform routes answer 404 to anyone but the verified owner;
// the /public routes answer 404 until the owner publishes and the server switch OWNER_PROFILE_PUBLIC is on.
export type OwnerProfileFileKind = 'photo' | 'cv';

export const getOwnerProfile = () => apiGet<OwnerProfileAdminView>('/platform/owner-profile');
export const saveOwnerProfile = (content: OwnerProfileContent) => apiPut<OwnerProfileAdminView>('/platform/owner-profile', { content });
export const previewOwnerProfile = () => apiGet<OwnerProfilePublicView>('/platform/owner-profile/preview');
export const publishOwnerProfile = () => apiPost<OwnerProfileAdminView>('/platform/owner-profile/publish');
export const unpublishOwnerProfile = () => apiPost<OwnerProfileAdminView>('/platform/owner-profile/unpublish');
export const removeOwnerProfileFile = (kind: OwnerProfileFileKind) => apiDelete<OwnerProfileAdminView>(`/platform/owner-profile/files/${kind}`);
export const ownerProfileFileUrl = (kind: OwnerProfileFileKind) => apiGet<{ url: string }>(`/platform/owner-profile/files/${kind}/url`);
export const ownerProfileAudit = () => apiGet<{ action: string; userEmail: string | null; createdAt: string }[]>('/platform/owner-profile/audit');

/** Uploads straight to storage with a short-lived link, then asks the API to check the stored bytes. */
export async function uploadOwnerProfileFile(kind: OwnerProfileFileKind, file: File): Promise<OwnerProfileAdminView> {
  const link = await apiPost<{ uploadUrl: string; storageKey: string; contentType: string; maxSizeBytes: number }>('/platform/owner-profile/upload-url', { kind });
  if (file.size > link.maxSizeBytes) throw new Error(`The file must be under ${Math.round(link.maxSizeBytes / 1024 / 1024)} MB.`);
  await axios.put(link.uploadUrl, file, { headers: { 'Content-Type': link.contentType } });
  return apiPost<OwnerProfileAdminView>('/platform/owner-profile/files', { kind, storageKey: link.storageKey });
}

/** A site picture (project image or second portrait): uploaded and checked like the photo, then kept by its id. */
export async function uploadOwnerProfileImage(file: File): Promise<string> {
  const link = await apiPost<{ uploadUrl: string; storageKey: string; contentType: string; maxSizeBytes: number }>('/platform/owner-profile/upload-url', { kind: 'image' });
  if (file.size > link.maxSizeBytes) throw new Error(`The picture must be under ${Math.round(link.maxSizeBytes / 1024 / 1024)} MB.`);
  await axios.put(link.uploadUrl, file, { headers: { 'Content-Type': link.contentType } });
  return (await apiPost<{ imageId: string }>('/platform/owner-profile/images', { storageKey: link.storageKey })).imageId;
}
export const ownerProfileImageUrls = () => apiGet<Record<string, string>>('/platform/owner-profile/images/urls');
export const removeOwnerProfileImage = (id: string) => apiDelete<{ removed: boolean }>(`/platform/owner-profile/images/${id}`);

// Public: no sign-in.
export const getPublicOwnerProfile = () => apiGet<OwnerProfilePublicView>('/public/owner-profile');
export const publicOwnerProfileFileUrl = (kind: OwnerProfileFileKind) => `${API_BASE}/public/owner-profile/${kind}`;
export const publicOwnerProfileImageUrl = (id: string) => `${API_BASE}/public/owner-profile/image/${id}`;
