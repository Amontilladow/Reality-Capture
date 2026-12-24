import { API_BASE, apiDelete, apiGet, apiPost, http } from './client';
import type { DocumentCategory } from '@engineeringos/types';

export type QrEntityType = 'site_drawing' | 'library_document';
export type QrAccessMode = 'members' | 'public';

export interface QrLinkCreated { id: string; token: string; path: string; accessMode: QrAccessMode; expiresAt: string | null; label: string | null }
export interface QrLinkSummary {
  id: string; accessMode: QrAccessMode; label: string | null; expiresAt: string | null; revokedAt: string | null; createdAt: string;
  viewCount: number; downloadCount: number; lastAccessedAt: string | null; createdByName: string | null; canRevoke: boolean;
  state: 'active' | 'expired' | 'revoked';
}
export interface QrLinkInfo {
  kind: QrEntityType; accessMode: QrAccessMode; expiresAt: string | null; title: string; fileName: string;
  // Projects Documents Hub: which category a shared site_drawing entity belongs to (missing = Site Drawings).
  documentCategory?: DocumentCategory; categoryLabel?: string; contractorName?: string | null;
  drawingNumber?: string; revision?: string; scannedRevision?: string | null; outOfDate?: boolean; statusLabel?: string; issueDate?: string | null;
  version?: number;
  // EDAR (Site Drawings): the M4 Engineering release status, separate from the consultant status above.
  m4ReleaseStatus?: string | null; m4ReleaseLabel?: string | null; releasedForConstruction?: boolean;
}
export type QrOpenResult = { requiresLogin: true } | { requiresLogin: false; info: QrLinkInfo };

export const createQrLink = (body: { entityType: QrEntityType; entityId: string; projectId?: string; accessMode: QrAccessMode; expiresInDays?: number }) =>
  apiPost<QrLinkCreated>('/qr-links', body);
export const listQrLinks = (entityType: QrEntityType, entityId: string) => apiGet<QrLinkSummary[]>('/qr-links', { params: { entityType, entityId } });
export const revokeQrLink = (id: string) => apiDelete<{ id: string; revoked: boolean }>(`/qr-links/${id}`);

// The full address people open (and the QR code carries). Built from the page's own origin so it always points at
// the site the link was made on.
export const qrLinkUrl = (token: string) => `${window.location.origin}/q/${token}`;

// Signed-in recipients use the authenticated endpoints; everyone else the public ones.
export const openQrLink = (token: string, signedIn: boolean) =>
  signedIn ? apiGet<QrOpenResult>(`/qr-links/open/${token}`) : apiGet<QrOpenResult>(`/public/qr/${token}`);

// A plain address for the public file (a normal browser download or "open in new tab", no script needed).
export const publicQrFileUrl = (token: string, inline: boolean) => `${API_BASE}/public/qr/${token}/file${inline ? '?inline=1' : ''}`;

// Signed-in: the stamped file as bytes (the API needs the sign-in header), or a library document's signed redirect.
export async function fetchQrFileBlob(token: string): Promise<{ blob: Blob; fileName: string }> {
  const res = await http.get(`/qr-links/open/${token}/file`, { responseType: 'blob' });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob: res.data as Blob, fileName: match?.[1] ?? 'document' };
}
