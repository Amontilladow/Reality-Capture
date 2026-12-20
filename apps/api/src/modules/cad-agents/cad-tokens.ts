import { createHash, randomBytes, timingSafeEqual } from 'crypto';

// Crockford base32 without I, L, O, U: easy to read out and type on a workstation.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Single-use enrollment code, e.g. "K7Q2-9MXA-4TRB-H3ZP" (80 bits). Only its SHA-256 is stored. */
export function newEnrollmentCode(): string {
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, b => ALPHABET[b % 32]).slice(0, 16).join('');
  return chars.match(/.{4}/g)!.join('-');
}

/** Normalises what a person typed: case, spaces and dashes do not matter. */
export function normaliseEnrollmentCode(input: string): string {
  const s = input.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.match(/.{1,4}/g)?.join('-') ?? '';
}

/** Device secret the agent stores under Windows DPAPI. 256 bits; only its SHA-256 is stored server-side. */
export function newDeviceToken(): string {
  return `cad_${randomBytes(32).toString('base64url')}`;
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
