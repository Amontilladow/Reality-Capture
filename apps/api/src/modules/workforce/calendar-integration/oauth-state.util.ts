import type { CalendarProvider } from './calendar-integration.service';
import { signOAuthStatePayload, verifyOAuthStatePayload } from '../../../common/crypto/signed-oauth-state';

// Signed OAuth state for the calendar connections (see
// common/crypto/signed-oauth-state.ts). It records the provider the flow was
// started for, and the callback checks it, so a Google state can't complete
// an Outlook connection or the other way round.
const PURPOSE = 'calendar-connection';

// Where the browser should land after the provider's consent screen: the
// Workforce page (the original flow) or the personal calendar (Command
// Center). Signed with the rest of the state, so it can't be tampered with
// into an open redirect; only these two values are ever honoured.
export type OAuthReturnTo = 'workforce' | 'calendar';

export interface OAuthStatePayload {
  companyId: string;
  userId: string;
  provider: CalendarProvider;
  issuedAt: number;
  returnTo?: OAuthReturnTo;
}

export function signOAuthState(
  secret: string, companyId: string, userId: string, provider: CalendarProvider, returnTo?: OAuthReturnTo,
): string {
  return signOAuthStatePayload(secret, PURPOSE, { companyId, userId, provider, ...(returnTo ? { returnTo } : {}) });
}

/** Verifies the signature, age and purpose; with `provider`, also that the flow was started for it. */
export function verifyOAuthState(secret: string, state: string, provider?: CalendarProvider): OAuthStatePayload {
  const payload = verifyOAuthStatePayload<Omit<OAuthStatePayload, 'issuedAt'>>(secret, state, PURPOSE);
  if (provider !== undefined && payload.provider !== provider) throw new Error('OAuth state was issued for a different provider');
  return payload;
}
