const DEFAULT_ALLOWED_ORIGINS = 'http://localhost:5173';

/**
 * The browser origins allowed to call the API (REST CORS, the socket
 * gateways and Stripe return URLs): ALLOWED_ORIGINS split on commas, each
 * entry trimmed, blanks dropped. Unset means the local web dev server.
 */
export function parseAllowedOrigins(raw: string | undefined = process.env.ALLOWED_ORIGINS): string[] {
  return (raw ?? DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map(origin => origin.trim())
    .filter(origin => origin.length > 0);
}

/** Whether a socket handshake's Origin may connect. Non-browser clients (the mobile app) send none. */
export function isAllowedSocketOrigin(origin: string | undefined): boolean {
  return !origin || parseAllowedOrigins().includes(origin);
}

/** The owner's personal website (moe.m4os.com, owner's word 30 Dec 2026). It only reads the public owner profile. */
export const PERSONAL_SITE_ORIGIN = 'https://moe.m4os.com';
const PERSONAL_SITE_PATH = /^\/api\/v1\/public\/owner-profile(?:\/|\?|$)/;

export interface CorsDecision { origin: boolean; credentials: boolean }

/**
 * Per-request CORS decision. ALLOWED_ORIGINS keep full access with credentials, as before. The personal site's origin
 * is added on top of whatever ALLOWED_ORIGINS holds, but only for the public owner-profile routes and never with
 * credentials, so a page on moe.m4os.com can read the published profile and nothing that needs a sign-in.
 */
export function corsDecision(origin: string | undefined, path: string, allowed: readonly string[]): CorsDecision {
  if (origin && allowed.includes(origin)) return { origin: true, credentials: true };
  if (origin === PERSONAL_SITE_ORIGIN && PERSONAL_SITE_PATH.test(path)) return { origin: true, credentials: false };
  return { origin: false, credentials: false };
}
