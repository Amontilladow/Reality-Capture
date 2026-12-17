import { createHmac, timingSafeEqual } from 'node:crypto';

// OAuth callbacks are browser redirects with no JWT and no tenant context.
// Rather than store pending flows server-side (the callback would need a
// pre-tenant, cross-company lookup), the `state` parameter carries a signed,
// self-describing payload: who started the flow, for what, and when. The
// callback checks the signature, the purpose and the age, and needs no
// database read.
//
// Every integration signs with the same secret (JWT_ACCESS_SECRET), so each
// state names its purpose and verification demands an exact match: a state
// minted for one flow can never be replayed against another's callback.

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // long enough for a consent screen, short enough to limit a leaked URL

interface SignedFields { purpose: string; issuedAt: number }

export function signOAuthStatePayload<T extends object>(secret: string, purpose: string, fields: T): string {
  const payload: T & SignedFields = { ...fields, purpose, issuedAt: Date.now() };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${payloadB64}.${hmac(secret, payloadB64)}`;
}

export function verifyOAuthStatePayload<T extends object>(secret: string, state: string, purpose: string): T & SignedFields {
  const parts = state.split('.');
  if (parts.length !== 2) throw new Error('Malformed OAuth state');
  const [payloadB64, signature] = parts;
  const given = Buffer.from(signature);
  const expected = Buffer.from(hmac(secret, payloadB64));
  // timingSafeEqual throws on unequal lengths; the signature length is fixed and public anyway.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('Invalid OAuth state signature');

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T & SignedFields;
  if (payload.purpose !== purpose) throw new Error('OAuth state was issued for a different purpose');
  if (typeof payload.issuedAt !== 'number' || Date.now() - payload.issuedAt > OAUTH_STATE_TTL_MS) throw new Error('OAuth state expired');
  return payload;
}

function hmac(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}
