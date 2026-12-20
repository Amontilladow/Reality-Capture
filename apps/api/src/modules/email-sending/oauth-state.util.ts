import type { EmailProvider } from '@engineeringos/types';
import { signOAuthStatePayload, verifyOAuthStatePayload } from '../../common/crypto/signed-oauth-state';

// Signed OAuth state for the email integrations (see signed-oauth-state.ts).
// The purpose names the provider, so a state signed for the Outlook flow
// can't be replayed against the Gmail callback, or the other way round.

export interface EmailOAuthStatePayload {
  companyId: string;
  userId: string;
  provider: EmailProvider;
  issuedAt: number;
}

const purpose = (provider: EmailProvider) => `email-integration:${provider}`;

export function signEmailOAuthState(secret: string, companyId: string, userId: string, provider: EmailProvider): string {
  return signOAuthStatePayload(secret, purpose(provider), { companyId, userId, provider });
}

export function verifyEmailOAuthState(secret: string, state: string, expectedProvider: EmailProvider): EmailOAuthStatePayload {
  const { companyId, userId, provider, issuedAt } = verifyOAuthStatePayload<Omit<EmailOAuthStatePayload, 'issuedAt'>>(
    secret, state, purpose(expectedProvider),
  );
  return { companyId, userId, provider, issuedAt };
}
