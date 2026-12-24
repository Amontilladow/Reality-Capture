import { M4_RELEASE_STATUS_LABELS, M4_RELEASE_STATUS_SHORT, EDAR_ACTION_STATUS_LABELS, EDAR_STAMP_AMBER, EDAR_STAMP_GREEN, type EdarActionStatus, type M4ReleaseStatus, type SiteDrawingOverlay } from '@engineeringos/types';
import { StatusBadge } from '../../ui/Badge';
import type { StatusTone } from '../../../lib/status-tone';

// One look for the M4 Engineering release status everywhere (register, drawer, dashboard, phone rows). It is always
// shown apart from the consultant's status: the two are never merged into one badge.
export const M4_RELEASE_TONE: Record<M4ReleaseStatus, StatusTone> = {
  PENDING_REVIEW: 'warning', UNDER_REVIEW: 'progress', UNDER_RECTIFICATION: 'progress', PENDING_VERIFICATION: 'info',
  ON_HOLD: 'danger', RELEASED: 'success', REVIEW_REQUIRED: 'critical',
};

export const EDAR_ACTION_TONE: Record<EdarActionStatus, StatusTone> = {
  OPEN: 'warning', ASSIGNED: 'progress', PENDING_VERIFICATION: 'info', VERIFIED: 'success', CLOSED_NO_CHANGE: 'success', SUPERSEDED: 'neutral',
};

export function M4ReleaseBadge({ status, short = false }: { status: M4ReleaseStatus | null | undefined; short?: boolean }) {
  if (!status) return <span className="text-ink-500 text-xs">Not applicable</span>;
  return <StatusBadge tone={M4_RELEASE_TONE[status]} label={short ? M4_RELEASE_STATUS_SHORT[status] : M4_RELEASE_STATUS_LABELS[status]} dot />;
}

export function EdarActionBadge({ status }: { status: EdarActionStatus }) {
  return <StatusBadge tone={EDAR_ACTION_TONE[status]} label={EDAR_ACTION_STATUS_LABELS[status]} />;
}

// "4 h 10 min left" / "Overdue by 2 h" / "Disposed" for the 24-hour review SLA.
export function slaText(slaDueAt: string | null | undefined, now: number = Date.now()): { text: string; overdue: boolean } | null {
  if (!slaDueAt) return null;
  const diff = new Date(slaDueAt).getTime() - now;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  const span = h >= 48 ? `${Math.floor(h / 24)} d` : h > 0 ? `${h} h ${m} min` : `${m} min`;
  return diff >= 0 ? { text: `${span} left`, overdue: false } : { text: `Overdue by ${span}`, overdue: true };
}

export function SlaCell({ slaDueAt, disposed, released }: { slaDueAt: string | null | undefined; disposed?: boolean; released?: boolean }) {
  if (released) return <span className="text-ok text-xs">Released</span>;
  const s = slaText(slaDueAt);
  if (!s) return <span className="text-ink-500 text-xs">Not submitted</span>;
  if (disposed) return <span className="text-ink-300 text-xs">Assessed</span>;
  return <span className={`text-xs font-semibold tabular-nums ${s.overdue ? 'text-danger' : 'text-warn'}`}>{s.text}</span>;
}

export function formatDateTime(v: string | null | undefined): string {
  if (!v) return '';
  return new Date(v).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// The on-screen stamp for a current Site Drawing whose file was served unstamped (reviewers viewing the original,
// or a released drawing). Mirrors the burned-in EDAR stamp in the viewer's two-line stamp format.
export function edarOverlay(status: M4ReleaseStatus | null | undefined): SiteDrawingOverlay {
  if (status === 'RELEASED') {
    return { label: 'M4 ENGINEERING REVIEWED & RELEASED', lines: ['M4 ENGINEERING RELEASED', 'RELEASED FOR CONSTRUCTION'], color: EDAR_STAMP_GREEN };
  }
  return { label: 'M4 ENGINEERING PENDING REVIEW', lines: ['M4 ENGINEERING PENDING', 'NOT RELEASED FOR CONSTRUCTION'], color: EDAR_STAMP_AMBER };
}
