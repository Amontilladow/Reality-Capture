import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PART_BYTES, RECORD_BYTES, TAG_BYTES, b64u, buildShareLink, decryptRecord, deriveKeys, encryptRecord,
  encryptedSize, open, parseShareHash, partCount, recordIv, seal,
} from './crypto';
import { downloadStoredFile } from './stored';

const key16 = () => crypto.getRandomValues(new Uint8Array(16));

describe('share crypto layout', () => {
  it('matches the API constants exactly (the server predicts ciphertext sizes from them)', () => {
    const api = readFileSync(resolve(__dirname, '../../../../api/src/modules/share/share.constants.ts'), 'utf8');
    expect(api).toContain(`SHARE_RECORD_BYTES = 1024 * 1024`);
    expect(api).toContain(`SHARE_TAG_BYTES = ${TAG_BYTES}`);
    expect(api).toContain(`SHARE_PART_RECORDS = ${PART_BYTES / (RECORD_BYTES + TAG_BYTES)}`);
    expect(RECORD_BYTES).toBe(1024 * 1024);
  });
  it('sizes: one tag per record, one record for an empty file', () => {
    expect(encryptedSize(0)).toBe(16);
    expect(encryptedSize(RECORD_BYTES * 2 + 5)).toBe(RECORD_BYTES * 2 + 5 + 48);
    expect(partCount(encryptedSize(3 * 1024 ** 3))).toBe(192);
  });
  it('IVs differ per object and per record', () => {
    expect(b64u.enc(recordIv(0, 1))).not.toBe(b64u.enc(recordIv(1, 1)));
    expect(b64u.enc(recordIv(0, 1))).not.toBe(b64u.enc(recordIv(0, 2)));
    expect(recordIv(2, 2 ** 33).length).toBe(12);
  });
});

describe('keys and sealing', () => {
  it('derives separate signal/store keys; sealed messages round-trip and reject the wrong key', async () => {
    const k = await deriveKeys(key16());
    const other = await deriveKeys(key16());
    const sealed = await seal(k.signal, { t: 'offer', x: 1 });
    await expect(open(k.signal, sealed)).resolves.toEqual({ t: 'offer', x: 1 });
    await expect(open(k.store, sealed)).rejects.toBeTruthy();
    await expect(open(other.signal, sealed)).rejects.toBeTruthy();
  });
  it('a record decrypts only at its own position (no reordering or swapping)', async () => {
    const { store } = await deriveKeys(key16());
    const ct = await encryptRecord(store, 3, 7, new TextEncoder().encode('hello'));
    expect(new TextDecoder().decode(await decryptRecord(store, 3, 7, ct))).toBe('hello');
    await expect(decryptRecord(store, 3, 8, ct)).rejects.toBeTruthy();
  });
});

describe('links', () => {
  it('builds and parses /share#m4s=<id>.<key>', () => {
    const raw = key16();
    const link = buildShareLink('AbCdEfGhIjKlMnOpQrStUv', raw);
    expect(link).toMatch(/\/share#m4s=AbCdEfGhIjKlMnOpQrStUv\.[A-Za-z0-9_-]{22}$/);
    const parsed = parseShareHash(new URL(link).hash)!;
    expect(parsed.id).toBe('AbCdEfGhIjKlMnOpQrStUv');
    expect(Array.from(parsed.rawKey)).toEqual(Array.from(raw));
  });
  it('rejects truncated links', () => {
    expect(parseShareHash('#m4s=AbCdEfGhIjKlMnOpQrStUv.short')).toBeNull();
    expect(parseShareHash('#m4s=short.AAAAAAAAAAAAAAAAAAAAAA')).toBeNull();
  });
});

describe('stored download', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('streams, decrypts across record boundaries and arbitrary network chunking', async () => {
    const keys = await deriveKeys(key16());
    const plain = crypto.getRandomValues(new Uint8Array(65536)); // fill pattern below makes it 2.5 records
    const size = RECORD_BYTES * 2 + RECORD_BYTES / 2;
    const data = new Uint8Array(size);
    for (let o = 0; o < size; o += plain.length) data.set(plain.subarray(0, Math.min(plain.length, size - o)), o);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let o = 0, c = 0; o < size; o += RECORD_BYTES, c++) parts.push(await encryptRecord(keys.store, 4, c, data.slice(o, o + RECORD_BYTES)));
    const cipher = new Uint8Array(await new Blob(parts).arrayBuffer());
    expect(cipher.length).toBe(encryptedSize(size));

    // Deliver in odd-sized network chunks.
    const body = new ReadableStream<Uint8Array>({
      start(ctl) { for (let o = 0; o < cipher.length; o += 77_777) ctl.enqueue(cipher.slice(o, o + 77_777)); ctl.close(); },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    const out: Uint8Array<ArrayBuffer>[] = [];
    const sink = { write: vi.fn(async (c: Uint8Array) => { out.push(c.slice()); }), close: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
    const progress = vi.fn();
    await downloadStoredFile(keys, 4, 'https://r2/x', sink, progress);
    const got = new Uint8Array(await new Blob(out).arrayBuffer());
    expect(got.length).toBe(size);
    expect(got.every((b, i) => b === data[i])).toBe(true);
    expect(sink.close).toHaveBeenCalled();
    expect(progress).toHaveBeenLastCalledWith(size);
  });

  it('fails cleanly with the wrong key (tampered or incomplete link)', async () => {
    const keys = await deriveKeys(key16());
    const wrong = await deriveKeys(key16());
    const ct = await encryptRecord(keys.store, 0, 0, new Uint8Array([1, 2, 3]));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct)));
    const sink = { write: vi.fn(async () => {}), close: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
    await expect(downloadStoredFile(wrong, 0, 'https://r2/x', sink, () => {})).rejects.toThrow(/could not be decrypted/);
    expect(sink.abort).toHaveBeenCalled();
    expect(sink.close).not.toHaveBeenCalled();
  });
});
