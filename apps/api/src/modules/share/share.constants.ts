// M4OS Share limits and the stored-file encryption layout. The web client
// (apps/web/src/lib/share/) must use the same RECORD/PART layout: the server
// predicts each object's exact ciphertext size from it and rejects uploads
// that don't match.

export const SHARE_MAX_SHARE_BYTES = 3 * 1024 ** 3;   // 3 GB per stored share (plaintext)
export const SHARE_USER_QUOTA_BYTES = 20 * 1024 ** 3; // 20 GB live per user
export const SHARE_TTL_DAYS = 15;
export const SHARE_MAX_FILES = 100;
export const SHARE_MAX_MANIFEST_BYTES = 64 * 1024;     // encrypted file list (names/types)
export const SHARE_STALE_UPLOAD_HOURS = 24;           // unfinished uploads are removed after this

// Each file is encrypted as a sequence of AES-GCM records of RECORD plaintext
// bytes (the last may be shorter; an empty file is one empty record), each
// followed by its 16-byte tag. Parts are PART_RECORDS whole records, so a
// part boundary never splits a record and R2's 5 MiB minimum part size holds.
export const SHARE_RECORD_BYTES = 1024 * 1024;
export const SHARE_TAG_BYTES = 16;
export const SHARE_PART_RECORDS = 16;
export const SHARE_PART_BYTES = SHARE_PART_RECORDS * (SHARE_RECORD_BYTES + SHARE_TAG_BYTES);

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function encryptedSize(plainBytes: number): number {
  const records = Math.max(1, Math.ceil(plainBytes / SHARE_RECORD_BYTES));
  return plainBytes + records * SHARE_TAG_BYTES;
}

export function partCount(encryptedBytes: number): number {
  return Math.max(1, Math.ceil(encryptedBytes / SHARE_PART_BYTES));
}

export const shareObjectPrefix = (companyId: string, id: string) => `p2p-shares/${companyId}/${id}/`;
