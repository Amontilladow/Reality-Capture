// True when a mail/OAuth provider call failed because the user's grant is no
// longer usable (revoked, expired or consent withdrawn), so only reconnecting
// will fix it. False for timeouts, network errors and provider 5xx/429, which
// are transient and must not tell the user to reconnect.
//
// Google and Microsoft token endpoints both answer a dead refresh token with
// HTTP 400 and an OAuth error code in the JSON body ({"error":"invalid_grant"});
// the error message alone does not carry it, so the parsed body (exposed by
// HttpRequestError.response) has to be read. Graph/Gmail API calls with a bad access token give 401.
// IMAP login failures surface as EAUTH / authenticationFailed.
const REAUTH_CODES = new Set(['invalid_grant', 'interaction_required', 'consent_required']);

export function isOAuthAuthRejection(e: unknown): boolean {
  const err = e as {
    response?: { status?: number; data?: { error?: unknown } };
    authenticationFailed?: boolean;
    code?: string;
    message?: string;
  } | null;
  if (!err) return false;
  if (err.response?.status === 401) return true;
  const oauthCode = err.response?.data?.error;
  if (typeof oauthCode === 'string' && REAUTH_CODES.has(oauthCode)) return true;
  if (err.authenticationFailed === true || err.code === 'EAUTH') return true;
  return /invalid_grant/.test(String(err.message));
}
