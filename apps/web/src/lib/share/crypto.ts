// M4OS Share cryptography. The 128-bit link key lives only in the share
// link's #fragment (browsers never send fragments to a server). Two keys are
// derived from it with HKDF: one encrypts signaling messages, the other
// encrypts stored files. Neither the API nor object storage ever sees it.
//
// Stored-file layout (must match apps/api/src/modules/share/share.constants.ts):
// each file is a sequence of AES-GCM records of RECORD_BYTES plaintext (the
// last may be shorter; an empty file is one empty record), each followed by
// its 16-byte tag. The IV is (object index: 4 bytes, record counter: 8 bytes),
// unique per record under a key that is used for exactly one share.

export const RECORD_BYTES = 1024 * 1024;
export const TAG_BYTES = 16;
export const PART_RECORDS = 16;
export const PART_BYTES = PART_RECORDS * (RECORD_BYTES + TAG_BYTES);
export const MANIFEST_INDEX = 0xffffffff;

/** Bytes backed by a plain ArrayBuffer (what WebCrypto accepts). */
export type Bytes = Uint8Array<ArrayBuffer>;

export const b64u = {
  enc(bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str: string): Bytes {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};

export const randomId = (bytes: number) => b64u.enc(crypto.getRandomValues(new Uint8Array(bytes)));

export interface ShareKeys { signal: CryptoKey; store: CryptoKey }

export async function deriveKeys(raw: Bytes): Promise<ShareKeys> {
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const derive = (info: string) => crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(info) },
    base, { name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt'],
  );
  return { signal: await derive('m4os-share signal v1'), store: await derive('m4os-share store v1') };
}

export async function seal(key: CryptoKey, obj: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64u.enc(out);
}

export async function open<T>(key: CryptoKey, payload: string): Promise<T> {
  const bytes = b64u.dec(payload);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

export function recordIv(objectIndex: number, counter: number): Bytes {
  const iv = new Uint8Array(12);
  const v = new DataView(iv.buffer);
  v.setUint32(0, objectIndex);
  v.setUint32(4, Math.floor(counter / 2 ** 32));
  v.setUint32(8, counter >>> 0);
  return iv;
}

export async function encryptRecord(key: CryptoKey, objectIndex: number, counter: number, plain: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: recordIv(objectIndex, counter) }, key, plain));
}

export async function decryptRecord(key: CryptoKey, objectIndex: number, counter: number, cipher: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: recordIv(objectIndex, counter) }, key, cipher));
}

export function encryptedSize(plainBytes: number): number {
  return plainBytes + Math.max(1, Math.ceil(plainBytes / RECORD_BYTES)) * TAG_BYTES;
}

export function partCount(encryptedBytes: number): number {
  return Math.max(1, Math.ceil(encryptedBytes / PART_BYTES));
}

/** Share links: <origin>/share#m4s=<id>.<key>. */
export function buildShareLink(id: string, rawKey: Bytes): string {
  return `${window.location.origin}/share#m4s=${id}.${b64u.enc(rawKey)}`;
}

export function parseShareHash(hash: string): { id: string; rawKey: Bytes } | null {
  const m = /(?:^#|&)m4s=([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{22})(?:&|$)/.exec(hash);
  if (!m) return null;
  try {
    const rawKey = b64u.dec(m[2]);
    return rawKey.length === 16 ? { id: m[1], rawKey } : null;
  } catch {
    return null;
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  let v = n;
  do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
