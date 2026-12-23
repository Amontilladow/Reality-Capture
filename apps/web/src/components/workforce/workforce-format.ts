import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Renders '-' instead of "NaN%"/"NaNh NaNm" whenever a numeric field isn't
// actually a finite number; a stale cache, a future backend change, or a
// malformed row must never surface raw NaN to the user (regardless of the
// fact that computeFactors() on the backend already guards its own
// divisions; this is the last line of defense, not a duplicate of that).
export function pct(n: number | undefined | null): string {
  return typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n * 100)}%` : '—';
}

export function formatHm(seconds: number | undefined | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

// productivity_scores.score is a NUMERIC(5,2) column; postgres.js returns
// NUMERIC as a string to avoid precision loss, so `score.score` may arrive
// as "0.00" (a string), not a number, despite the shared type declaring it
// as `number`. Coerce defensively rather than trusting the wire value.
export function safeNumber(n: unknown): number | undefined {
  const v = typeof n === 'number' ? n : typeof n === 'string' ? Number(n) : NaN;
  return Number.isFinite(v) ? v : undefined;
}

// Role codes read as titles ("Technical manager", not "technical_manager";
// user test 19 Dec 2026).
export function roleLabel(role: string | null | undefined): string {
  if (!role) return '';
  return (COMPANY_ROLE_LABELS as Record<string, string>)[role] ?? role.replace(/_/g, ' ');
}
