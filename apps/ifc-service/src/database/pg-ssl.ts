import type { ConnectionOptions } from 'tls';
// Deliberately an independent copy of apps/api/src/database/pg-ssl.ts so this
// service builds and deploys without importing apps/api code.

/**
 * TLS options for the Postgres connection, chosen by DB_SSL / DB_SSL_MODE.
 *
 * DB_SSL_MODE (only read when DB_SSL=true), named after libpq's sslmode:
 *  - "verify-ca" (default): encrypt and verify the server certificate's chain
 *    against DB_CA_CERT (or Node's trust store when unset). Hostname is not
 *    checked, because Render's self-signed cert CN is the database UUID, not
 *    the "dpg-..." host we connect to.
 *  - "require": encrypt, but do not verify the certificate. Used on Render's
 *    private network, where the managed database issues a NEW self-signed
 *    certificate on every restart: a pinned DB_CA_CERT then stops matching and
 *    the API loses the database (incident of 9-10 Dec 2026, about 14 hours).
 *    Traffic stays encrypted; impersonating the database would need a position
 *    inside Render's private network.
 *
 * Any other value fails closed to "verify-ca".
 */
export type PgSslMode = 'verify-ca' | 'require';

export function resolvePgSslMode(raw: string | undefined): PgSslMode {
  return raw?.trim().toLowerCase() === 'require' ? 'require' : 'verify-ca';
}

export function buildPgSsl(opts: {
  ssl: string | undefined;
  mode: string | undefined;
  caCert: string | undefined;
}): false | ConnectionOptions {
  if (opts.ssl !== 'true') return false;

  if (resolvePgSslMode(opts.mode) === 'require') {
    return { rejectUnauthorized: false };
  }

  return {
    rejectUnauthorized: true,
    ca: opts.caCert || undefined,
    // Chain verification against the pinned CA is what prevents MITM; only the
    // hostname check is skipped (see the doc comment above).
    checkServerIdentity: () => undefined,
  };
}
