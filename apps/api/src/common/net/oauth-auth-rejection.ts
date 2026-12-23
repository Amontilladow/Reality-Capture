import { HttpRequestError } from '../http/request-json';

// True when a mail/OAuth provider call failed because the user's grant is no
// longer usable (revoked, expired or consent withdrawn), so only reconnecting
// will fix it. False for timeouts, network errors and provider 5xx/429, which
// are transient and must not tell the user to reconnect.
//
// Google and Microsoft token endpoints both answer a dead refresh token with
// HTTP 400 and an OAuth error code in the JSON body ({"error":"invalid_grant"});
// the error message alone does not carry it, so the parsed body
// (HttpRequestError.json) has to be read. Graph/Gmail API calls with a bad access token give 401.
// IMAP login failures surface as EAUTH / authenticationFailed.
const REAUTH_CODES = new Set(['invalid_grant', 'interaction_required', 'consent_required']);

export function isOAuthAuthRejection(e: unknown): boolean {
  if (e instanceof HttpRequestError) {
    if (e.status === 401) return true;
    const body = e.json;
    const oauthCode = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
    if (typeof oauthCode === 'string' && REAUTH_CODES.has(oauthCode)) return true;
  }
  const err = e as { authenticationFailed?: boolean; code?: string; message?: string } | null;
  if (!err) return false;
  if (err.authenticationFailed === true || err.code === 'EAUTH') return true;
  return /invalid_grant/.test(String(err.message));
}
