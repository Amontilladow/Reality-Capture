import axios from 'axios';
import { http, API_BASE } from '../api';
import {
  MANIFEST_INDEX, PART_RECORDS, RECORD_BYTES, TAG_BYTES, type ShareKeys,
  type Bytes, decryptRecord, encryptRecord, encryptedSize, partCount,
} from './crypto';
import type { ManifestEntry } from './live';
import type { FileSink } from './sink';

// Stored ("keep the link working after I close this tab") shares. Files are
// encrypted here, record by record, before they leave the browser; storage
// only ever receives ciphertext. Limits are enforced by the API.

export const STORED_MAX_BYTES = 3 * 1024 ** 3;
export const STORED_TTL_DAYS = 15;
const MAX_MANIFEST_PLAIN = 64 * 1024;
const PARALLEL_PARTS = 3;
const URL_BATCH = 20;

export interface StoredUsage { usedBytes: number; quotaBytes: number; maxShareBytes: number; ttlDays: number }
export interface StoredShareRow { id: string; status: 'uploading' | 'ready'; fileCount: number; totalBytes: number; createdAt: string; expiresAt: string }

export async function listMyShares(): Promise<{ shares: StoredShareRow[]; usage: StoredUsage }> {
  return (await http.get('/share/my')).data.data;
}

export async function deleteMyShare(id: string): Promise<void> {
  await http.delete(`/share/my/${id}`);
}

/** API error text for display ("You have 2.0 GB of stored-share space left ..."). */
export function storedErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const d = err.response?.data as { error?: { message?: string }; message?: string | string[] } | undefined;
    const m = d?.error?.message ?? d?.message;
    if (m) return Array.isArray(m) ? m.join(' ') : m;
  }
  return err instanceof Error ? err.message : 'Something went wrong.';
}

async function putWithRetry(url: string, body: Bytes, signal?: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { method: 'PUT', body, signal });
      if (r.ok) return;
      throw new Error(`Storage answered ${r.status}`);
    } catch (err) {
      if (signal?.aborted || attempt >= 4) throw err;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}

async function encryptPart(key: CryptoKey, file: File, index: number, part: number): Promise<Bytes> {
  if (file.size === 0) return encryptRecord(key, index, 0, new Uint8Array(0));
  const start = (part - 1) * PART_RECORDS * RECORD_BYTES;
  const end = Math.min(file.size, start + PART_RECORDS * RECORD_BYTES);
  const plain = new Uint8Array(await file.slice(start, end).arrayBuffer());
  const out = new Uint8Array(encryptedSize(plain.length));
  let w = 0;
  for (let o = 0; o < plain.length; o += RECORD_BYTES) {
    const rec = await encryptRecord(key, index, (start + o) / RECORD_BYTES, plain.subarray(o, o + RECORD_BYTES));
    out.set(rec, w);
    w += rec.length;
  }
  return out;
}

async function uploadObject(id: string, obj: string, parts: number, makePart: (n: number) => Promise<Bytes>, onPart: (n: number, bytes: number) => void, signal?: AbortSignal) {
  const urls = new Map<number, string>();
  const urlFor = async (n: number) => {
    if (!urls.has(n)) {
      const batch = Array.from({ length: Math.min(URL_BATCH, parts - n + 1) }, (_, k) => n + k);
      const r = (await http.post(`/share/my/${id}/objects/${obj}/parts`, { partNumbers: batch })).data.data as { urls: Record<string, string> };
      for (const [k, v] of Object.entries(r.urls)) urls.set(Number(k), v);
    }
    return urls.get(n)!;
  };
  let next = 1;
  const worker = async () => {
    while (next <= parts) {
      const n = next++;
      if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
      const body = await makePart(n);
      await putWithRetry(await urlFor(n), body, signal);
      onPart(n, body.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, parts) }, worker));
  await http.post(`/share/my/${id}/objects/${obj}/complete`);
}

/** Encrypts and uploads every file. onProgress reports ciphertext bytes uploaded out of the total. */
export async function uploadStored(id: string, keys: ShareKeys, files: File[], onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ expiresAt: string }> {
  const entries: ManifestEntry[] = files.map((f) => ({ name: f.name.slice(0, 255), size: f.size, type: f.type.slice(0, 100) }));
  const manifestPlain = new TextEncoder().encode(JSON.stringify({ v: 1, files: entries }));
  if (manifestPlain.length > MAX_MANIFEST_PLAIN) throw new Error('Too many files or very long file names for a stored share. Send them live instead.');
  const manifest = await encryptRecord(keys.store, MANIFEST_INDEX, 0, manifestPlain);

  await http.post('/share/my', { id, fileSizes: files.map((f) => f.size), manifestBytes: manifest.length });

  const total = manifest.length + files.reduce((s, f) => s + encryptedSize(f.size), 0);
  let done = 0;
  const tick = (_n: number, bytes: number) => { done += bytes; onProgress(done, total); };
  await uploadObject(id, 'manifest', 1, async () => manifest, tick, signal);
  for (let i = 0; i < files.length; i++) {
    await uploadObject(id, String(i), partCount(encryptedSize(files[i].size)), (n) => encryptPart(keys.store, files[i], i, n), tick, signal);
  }
  return (await http.post(`/share/my/${id}/finalize`)).data.data as { expiresAt: string };
}

export type StoredLookup =
  | { status: 'ready'; expiresAt: string; manifestUrl: string; files: { url: string; size: number }[] }
  | { status: 'uploading' }
  | { status: 'missing' };

/** Public lookup by link id: no login needed. */
export async function lookupStored(id: string): Promise<StoredLookup> {
  const r = await fetch(`${API_BASE}/share/stored/${id}`);
  if (r.status === 404) return { status: 'missing' };
  if (!r.ok) throw new Error(`Could not check for stored files (${r.status}).`);
  return (await r.json()).data as StoredLookup;
}

export async function readStoredManifest(keys: ShareKeys, url: string): Promise<ManifestEntry[]> {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load the file list.');
  const plain = await decryptRecord(keys.store, MANIFEST_INDEX, 0, new Uint8Array(await r.arrayBuffer()));
  const m = JSON.parse(new TextDecoder().decode(plain)) as { files: ManifestEntry[] };
  return m.files;
}

/** Streams one stored file: download, decrypt each record, write. onProgress reports plaintext bytes. */
export async function downloadStoredFile(keys: ShareKeys, index: number, url: string, sink: FileSink, onProgress: (plainBytes: number) => void): Promise<void> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`Download failed (${r.status}).`);
  const reader = r.body.getReader();
  const rec = new Uint8Array(RECORD_BYTES + TAG_BYTES);
  let fill = 0;
  let counter = 0;
  let plainBytes = 0;
  const flush = async (bytes: Bytes) => {
    const plain = await decryptRecord(keys.store, index, counter++, bytes);
    await sink.write(plain);
    plainBytes += plain.length;
    onProgress(plainBytes);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      // value: network chunk; copied into the record buffer below.
      let o = 0;
      while (o < value.length) {
        const n = Math.min(rec.length - fill, value.length - o);
        rec.set(value.subarray(o, o + n), fill);
        fill += n;
        o += n;
        if (fill === rec.length) { await flush(rec.slice()); fill = 0; }
      }
    }
    if (fill > 0 || counter === 0) await flush(rec.slice(0, fill));
  } catch (err) {
    await sink.abort();
    throw (err as { name?: string })?.name === 'OperationError'
      ? new Error('This file could not be decrypted. The link may be incomplete or the file damaged.')
      : err;
  }
  await sink.close();
}
