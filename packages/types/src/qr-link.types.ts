// QR share links: what a scanned link describes, shared by the API (the
// /qr-links/open and /public/qr endpoints) and the web page that shows it.
import type { DocumentCategory } from './project-document.types';
import type { M4ReleaseStatus } from './edar.types';

export const QR_ENTITY_TYPES = ['site_drawing', 'library_document'] as const;
export type QrEntityType = (typeof QR_ENTITY_TYPES)[number];
export const QR_ACCESS_MODES = ['members', 'public'] as const;
export type QrAccessMode = (typeof QR_ACCESS_MODES)[number];

export interface QrLinkInfo {
  kind: QrEntityType;
  accessMode: QrAccessMode;
  expiresAt: string | null;
  title: string;
  fileName: string;
  // Drawings and the other Projects Documents Hub categories (all site_drawing
  // entities); missing = Site Drawings.
  documentCategory?: DocumentCategory;
  categoryLabel?: string;
  contractorName?: string | null;
  drawingNumber?: string;
  revision?: string;
  scannedRevision?: string | null;
  outOfDate?: boolean;
  statusLabel?: string;
  issueDate?: string | null;
  // Site Drawings (EDAR): the M4 Engineering release status, separate from the
  // consultant status above, and whether this link serves a released copy.
  m4ReleaseStatus?: M4ReleaseStatus | null;
  m4ReleaseLabel?: string | null;
  releasedForConstruction?: boolean;
  // Library documents
  version?: number;
}

export type QrOpenResult = { requiresLogin: true } | { requiresLogin: false; info: QrLinkInfo };
