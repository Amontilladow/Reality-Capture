import type { SessionInvalidationService } from '../modules/auth/session-invalidation.service';

/**
 * A SessionInvalidationService that never reports a session as stale and
 * delivers no events (no Redis): what specs that don't exercise invalidation
 * need to construct a service or gateway by hand.
 */
export function sessionInvalidationOff(): SessionInvalidationService {
  return {
    invalidateUserSessions: async () => undefined,
    isStale: async () => false,
    projectAccessRevoked: () => undefined,
    onUserInvalidated: () => undefined,
    onProjectAccessRevoked: () => undefined,
  } as unknown as SessionInvalidationService;
}
