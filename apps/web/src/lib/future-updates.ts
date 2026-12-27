import type { FutureUpdate } from './api/future-updates.api';

// The Today board's switch is part of the web build, so the browser reads it.
const WEB_FLAGS: Record<string, boolean> = {
  VITE_TODAY_BOARD: import.meta.env.VITE_TODAY_BOARD === 'true',
  // On when the personal entry host (moe.m4os.com) is configured for this build.
  VITE_OWNER_ENTRY_HOST: (import.meta.env.VITE_OWNER_ENTRY_HOST ?? '').trim() !== '',
};
export function isOnNow(f: FutureUpdate): boolean {
  if (f.checkedBy === 'web') return f.webFlag ? WEB_FLAGS[f.webFlag] === true : false;
  return f.onNow === true;
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export function sinceLine(f: FutureUpdate, now = Date.now()): string {
  if (!f.since) return 'Never switched on';
  const days = Math.max(0, Math.floor((now - Date.parse(f.since)) / 86_400_000));
  const verb = f.status === 'not_built' ? 'Scoped' : f.status === 'held' ? 'Held' : 'Off';
  const ago = days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
  return `${verb} since ${longDate(f.since)} (${ago})`;
}

