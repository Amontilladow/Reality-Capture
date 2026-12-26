import { apiGet } from './client';

// The Platform Owner's Future updates list. The API answers 404 to anyone else.
export type FutureUpdateStatus = 'off' | 'held' | 'not_built';
export type FutureUpdateNeed = 'server_setting' | 'migration' | 'outside_setup' | 'code_change' | 'cost' | 'decision';
export interface FutureUpdate {
  id: string; name: string; summary: string; area: string; status: FutureUpdateStatus; since: string | null; why: string;
  needs: FutureUpdateNeed[]; steps: string[]; cost: string | null; migrations?: number[]; webFlag?: string;
  /** Read live on the server (true/false); null when there is no switch to read or the web app checks it. */
  onNow: boolean | null; checkedBy: 'server' | 'web' | 'none';
}

export const listFutureUpdates = () => apiGet<FutureUpdate[]>('/platform/future-updates');
