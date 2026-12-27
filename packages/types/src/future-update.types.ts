// The Platform Owner's Future updates list (GET /platform/future-updates):
// every M4OS feature that is built or scoped but switched off. The API keeps
// the entries (future-updates.registry.ts); the web page shows them.

export type FutureUpdateStatus = 'off' | 'held' | 'not_built';
export type FutureUpdateNeed = 'server_setting' | 'migration' | 'outside_setup' | 'code_change' | 'cost' | 'decision';
export type FutureUpdateArea = 'Mail and alerts' | 'Mail and calendars' | 'Reports and BI' | 'Plans and payments' | 'Drawings' | 'Toolbox' | 'Huddle and sharing' | 'Workforce' | 'Platform';

/** One entry's fixed description (the registry adds its live check on the server). */
export interface FutureUpdateItem {
  id: string;
  name: string;
  /** What it does, in one line. */
  summary: string;
  area: FutureUpdateArea;
  status: FutureUpdateStatus;
  /** ISO date it was switched off, held or scoped; null when it was never switched on. */
  since: string | null;
  /** Why it is off, in plain words. */
  why: string;
  needs: FutureUpdateNeed[];
  /** Exactly what turning it on takes, in order. */
  steps: string[];
  /** Any spend, as known; null when it costs nothing. */
  cost: string | null;
  /** Held migration number(s) this item waits for. */
  migrations?: number[];
  /** The web build setting checked in the browser (VITE_*), for items the API cannot see. */
  webFlag?: string;
}

/** An entry as the API returns it: its live state as a boolean only, never a setting's value. */
export interface FutureUpdateView extends FutureUpdateItem {
  /** true or false when checked on the server; null when there is no switch to read or the web app checks it. */
  onNow: boolean | null;
  checkedBy: 'server' | 'web' | 'none';
}
