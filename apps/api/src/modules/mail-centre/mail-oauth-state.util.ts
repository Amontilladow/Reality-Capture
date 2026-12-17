import { signOAuthStatePayload, verifyOAuthStatePayload } from '../../common/crypto/signed-oauth-state';

// Signed OAuth state for the Mail Centre's Microsoft flow (see signed-oauth-state.ts).
const PURPOSE = 'mail-centre-microsoft';

interface MailState { companyId: string; userId: string }

export function signMailState(secret: string, companyId: string, userId: string): string {
  return signOAuthStatePayload<MailState>(secret, PURPOSE, { companyId, userId });
}

export function verifyMailState(secret: string, state: string): MailState {
  const { companyId, userId } = verifyOAuthStatePayload<MailState>(secret, state, PURPOSE);
  return { companyId, userId };
}
