import { create } from 'zustand';
import type { PushTarget } from '../lib/push/pushTarget';

// A tapped push waits here until the app is signed in and navigation is ready, then is consumed exactly once.
// This is what lets "tapped while signed out" log in first and then resume at the record.
export interface PendingOpen { notificationId: string | null; target: PushTarget }

interface PushState {
  pending: PendingOpen | null;
  unread: number;
  setPending: (p: PendingOpen | null) => void;
  setUnread: (n: number) => void;
}

export const usePushStore = create<PushState>((set) => ({
  pending: null,
  unread: 0,
  setPending: (pending) => set({ pending }),
  setUnread: (unread) => set({ unread }),
}));
