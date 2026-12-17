import { notificationRoute } from '@engineeringos/types';

// Pure logic (no React Native imports) so it can be unit-tested with node:test.
// What a notification, tapped in the tray or in the in-app list, should open.

export interface PushData {
  notificationId: string | null;
  resourceType: string | null;
  resourceId: string | null;
  projectId: string | null;
}

export type PushTarget =
  // Issues have a native screen in the app.
  | { kind: 'issue'; projectId: string; issueId: string }
  // Every other record opens as the exact M4OS web page, inside the app.
  | { kind: 'web'; path: string }
  // Nothing record-specific to open: show the Notification Center.
  | { kind: 'center' };

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= 200 ? v.trim() : null);

// The data block of a tapped push comes from outside the app: take only known string fields, bounded.
export function parsePushData(raw: unknown): PushData {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { notificationId: str(d.notificationId), resourceType: str(d.resourceType), resourceId: str(d.resourceId), projectId: str(d.projectId) };
}

// Same map the web bell and the web push use, so every surface opens the same page.
export function resolveTarget(d: Pick<PushData, 'resourceType' | 'resourceId' | 'projectId'>): PushTarget {
  if (!d.resourceType || !d.resourceId) return { kind: 'center' };
  if (d.resourceType === 'issue' && d.projectId) return { kind: 'issue', projectId: d.projectId, issueId: d.resourceId };
  const path = notificationRoute(d.resourceType, d.projectId ?? '', d.resourceId);
  return path ? { kind: 'web', path } : { kind: 'center' };
}

// Ids are opaque tokens of letters, digits, '-' and '_'; anything else never becomes part of a URL.
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
export function isSafeTarget(d: PushData): boolean {
  return [d.resourceId, d.projectId].every((v) => v === null || SAFE_ID.test(v));
}

export function webUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

// Target for a tapped push, or the Notification Center when the data is missing or suspicious.
export function targetFromPushData(raw: unknown): { data: PushData; target: PushTarget } {
  const data = parsePushData(raw);
  return { data, target: isSafeTarget(data) ? resolveTarget(data) : { kind: 'center' } };
}
