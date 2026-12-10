import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed, self-describing OAuth state for the Mail Centre flow. A distinct
// `purpose` means a state minted by any other integration (which share the
// signing secret) can never be replayed against this callback.
const PURPOSE = 'mail-centre-microsoft';
const TTL_MS = 10 * 60 * 1000;

interface Payload { companyId: string; userId: string; purpose: string; issuedAt: number }

export function signMailState(secret: string, companyId: string, userId: string): string {
  const payload: Payload = { companyId, userId, purpose: PURPOSE, issuedAt: Date.now() };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${createHmac('sha256', secret).update(b64).digest('base64url')}`;
}

export function verifyMailState(secret: string, state: string): { companyId: string; userId: string } {
  const parts = state.split('.');
  if (parts.length !== 2) throw new Error('Malformed OAuth state');
  const [b64, sig] = parts;
  const expected = Buffer.from(createHmac('sha256', secret).update(b64).digest('base64url'));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('Invalid OAuth state signature');
  const p = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as Payload;
  if (p.purpose !== PURPOSE) throw new Error('OAuth state was issued for a different purpose');
  if (Date.now() - p.issuedAt > TTL_MS) throw new Error('OAuth state expired');
  return { companyId: p.companyId, userId: p.userId };
}
