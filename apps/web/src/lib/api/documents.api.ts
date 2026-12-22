import type { Document, DocumentListItem, DocType, DocSource, PaginationQuery } from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiDelete } from './client';
import { contentTypeOf, presignedUpload } from './storage-upload';

export function listDocuments(projectId: string, query?: PaginationQuery & { docType?: string; discipline?: string }) {
  return apiGetWithMeta<DocumentListItem[]>(`/projects/${projectId}/documents`, { params: query });
}

export function getDocument(projectId: string, documentId: string) {
  return apiGet<Document & { downloadUrl?: string; links: unknown[] }>(`/projects/${projectId}/documents/${documentId}`);
}

export interface CreateDocumentPayload {
  docType: DocType;
  title: string;
  documentNumber?: string;
  revision?: string;
  status?: string;
  discipline?: string;
  source?: DocSource;
  externalId?: string;
  externalUrl?: string;
  storageKey?: string;
  documentDate?: string;
  receivedDate?: string;
  dueDate?: string;
}

export function createDocument(projectId: string, payload: CreateDocumentPayload) {
  return apiPost<Document>(`/projects/${projectId}/documents`, payload);
}

export function getDocumentUploadUrl(projectId: string, filename: string, contentType?: string) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(`/projects/${projectId}/documents/upload-url`, { filename, contentType });
}

export async function uploadDocumentFile(
  projectId: string,
  file: File,
  meta: Omit<CreateDocumentPayload, 'storageKey' | 'source'>,
): Promise<Document> {
  // Send the same content type to both calls so the server records the real
  // type. The presigned PUT does not sign Content-Type (see
  // StorageService.getUploadUrl()), so a mismatch would not fail the upload,
  // but the stored object keeps whatever type the PUT sends. A hardcoded 'application/pdf' fallback
  // here previously meant every upload signed as a PDF regardless of the
  // real file type; fine for actual PDFs, silently wrong for report-
  // attachment photos/images.
  const contentType = contentTypeOf(file);
  return presignedUpload(file, {
    requestUrl: () => getDocumentUploadUrl(projectId, file.name, contentType),
    register: (storageKey) => createDocument(projectId, { ...meta, storageKey, source: 'internal' }),
  }, { contentType });
}

// ── External share links; send a document outside the company without
// Dropbox/WeTransfer/etc. Mirrors progress-reports.api.ts's own
// share/public-page split exactly.

export interface DocumentShare {
  id: string;
  recipientEmail?: string;
  recipientName?: string;
  expiresAt: string;
  revokedAt?: string;
  usedAt?: string;
  createdBy: string;
  createdAt: string;
}

export function createDocumentShare(projectId: string, documentId: string, opts?: { recipientEmail?: string; recipientName?: string; expiresInDays?: number }) {
  return apiPost<DocumentShare & { shareUrl: string }>(`/projects/${projectId}/documents/${documentId}/shares`, opts ?? {});
}

export function listDocumentShares(projectId: string, documentId: string) {
  return apiGet<DocumentShare[]>(`/projects/${projectId}/documents/${documentId}/shares`);
}

export function revokeDocumentShare(projectId: string, documentId: string, shareId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/documents/${documentId}/shares/${shareId}`);
}

export interface DocumentExternalDetail {
  title: string;
  docType: DocType;
  documentNumber?: string;
  revision?: string;
  downloadUrl: string;
}

// ── Public, unauthenticated side (the /documents/external/:token page) ────
export function getDocumentByToken(token: string) {
  return apiGet<DocumentExternalDetail>(`/public/documents/${token}`);
}
