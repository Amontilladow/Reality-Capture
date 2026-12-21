// Pure rules for the phone-push lifecycle. No React Native imports, so they are unit-tested.

export type RegisterFailure = 'removed' | 'blocked' | 'other';

// The server answers a refused registration with 403 and error.code. Anything else (offline, 5xx, expired
// session) is "other": the app tries again on its next start and never treats it as a removal.
export function classifyRegisterError(err: unknown): RegisterFailure {
  const code = (err as { response?: { status?: number; data?: { error?: { code?: string } } } })?.response?.data?.error?.code;
  if (code === 'DEVICE_REVOKED_BY_ADMIN') return 'blocked';
  if (code === 'DEVICE_REMOVED') return 'removed';
  return 'other';
}

// Per-account keys: one person switching push off must not switch it off for the next person who signs in.
export const optOutKey = (userId: string) => `eos_push_opt_out_${userId}`;
export const pushStateKey = (userId: string) => `eos_push_state_${userId}`;

export type StoredPushState = 'removed' | 'blocked';
export const parseStoredState = (v: string | null): StoredPushState | null => (v === 'removed' || v === 'blocked' ? v : null);

// Automatic registration (app start, token refresh) must never re-enrol a phone that was removed or blocked.
// Only an explicit "turn on" from the person does.
export function mayAutoRegister(optedOut: boolean, state: StoredPushState | null): boolean {
  return !optedOut && state === null;
}

// A tapped notification is processed once, even if the OS hands the same response again after a relaunch.
export function isNewTap(lastHandledId: string | null, id: string): boolean {
  return lastHandledId !== id;
}
