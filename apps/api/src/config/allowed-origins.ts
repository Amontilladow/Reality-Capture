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
