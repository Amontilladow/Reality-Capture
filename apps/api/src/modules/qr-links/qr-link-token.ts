import { createHash, randomBytes } from 'crypto';

// A link token is 24 random bytes (192 bits), shown once when the link is created. Only its SHA-256 is stored,
// so a database read never reveals a working link.
export const TOKEN_BYTES = 24;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/; // 24 bytes in base64url

export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isTokenShape(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_RE.test(value);
}
