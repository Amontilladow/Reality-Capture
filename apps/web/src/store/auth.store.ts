import { create } from 'zustand';
import type { AuthenticatedUser } from '@engineeringos/types';

// Also the "has this browser ever held a session" hint read by
// lib/session-bootstrap.ts: set on sign-in, removed by clear() on sign-out or
// a failed refresh. Not a credential (the refresh token is httpOnly).
export const USER_KEY = 'eos.user';

interface AuthState {
  // In memory only: never persisted. The refresh token lives entirely in
  // an httpOnly cookie the API sets (see apps/api's auth.controller.ts),
  // unreadable by any page-context JavaScript, so a future XSS bug can't
  // exfiltrate it the way it previously could from localStorage. A page
  // reload loses this and re-establishes it via a silent refresh against
  // that cookie (see api.ts's bootstrapSession()).
  accessToken: string | null;
  user: AuthenticatedUser | null;
  // False until bootstrapSession() resolves (or fails) once on app start.
  // ProtectedRoute waits on this instead of redirecting to /login the
  // instant a fresh page load has no in-memory access token yet.
  isHydrated: boolean;
  setSession: (tokens: { accessToken: string }, user: AuthenticatedUser) => void;
  setAccessToken: (accessToken: string) => void;
  setUser: (user: AuthenticatedUser) => void;
  setHydrated: () => void;
  clear: () => void;
}

function readUser(): AuthenticatedUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthenticatedUser) : null;
  } catch {
    return null;
  }
}

// Storage can be blocked (private mode, policy). The user hint is only a
// convenience, so a failed write must never break sign-in or sign-out.
function writeUser(user: AuthenticatedUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    /* storage unavailable: in-memory state still carries the session */
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: readUser(),
  isHydrated: false,

  setSession: (tokens, user) => {
    writeUser(user);
    set({ accessToken: tokens.accessToken, user });
  },

  setAccessToken: (accessToken) => {
    set({ accessToken });
  },

  setUser: (user) => {
    writeUser(user);
    set({ user });
  },

  setHydrated: () => set({ isHydrated: true }),

  clear: () => {
    writeUser(null);
    set({ accessToken: null, user: null });
  },
}));
