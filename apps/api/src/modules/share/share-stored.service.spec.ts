/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService */
import { BadRequestException, ConflictException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ShareStoredService } from './share-stored.service';
import { SHARE_PART_BYTES, SHARE_RECORD_BYTES, encryptedSize, partCount } from './share.constants';
import { makeFakeDb, FakeRule } from '../../test-utils/fake-db';

const GB = 1024 ** 3;
const U = { id: '11111111-1111-4111-8111-111111111111', companyId: '22222222-2222-4222-8222-222222222222' } as any;
const ID = 'AbCdEfGhIjKlMnOpQrStUv';

function build(rules: FakeRule[] = [], size: number | null = null) {
  const { db, calls } = makeFakeDb(rules);
  const storage = {
    createMultipartUpload: jest.fn().mockResolvedValue('up-1'),
    getUploadPartUrl: jest.fn(async (_k: string, _u: string, n: number) => `https://r2/part/${n}`),
    completeMultipartUpload: jest.fn().mockResolvedValue(undefined),
    getObjectSize: jest.fn().mockResolvedValue(size),
    deleteIfExists: jest.fn().mockResolvedValue(undefined),
    abortMultipartUpload: jest.fn().mockResolvedValue(undefined),
    deletePrefix: jest.fn().mockResolvedValue(1),
    getReadUrl: jest.fn(async (k: string) => `https://r2/get/${k}`),
  };
  return { svc: new ShareStoredService(db, storage as any), calls, storage };
}
const used = (bytes: number): FakeRule => ({ match: /SUM\(total_bytes\)/, result: [{ used: String(bytes) }] });
const owned = (objects: any, extra: any = {}): FakeRule => ({
  match: /FOR UPDATE/, result: [{ id: ID, userId: U.id, status: 'uploading', objects, expiresAt: 'x', ...extra }],
});

describe('encryption layout', () => {
  it('adds one 16-byte tag per 1 MiB record, and one for an empty file', () => {
    expect(encryptedSize(0)).toBe(16);
    expect(encryptedSize(SHARE_RECORD_BYTES)).toBe(SHARE_RECORD_BYTES + 16);
    expect(encryptedSize(SHARE_RECORD_BYTES + 1)).toBe(SHARE_RECORD_BYTES + 1 + 32);
  });
  it('parts are whole records and at least 5 MiB, so a 3 GB file fits well under 10,000 parts', () => {
    expect(SHARE_PART_BYTES).toBeGreaterThanOrEqual(5 * 1024 * 1024);
    expect(partCount(encryptedSize(3 * GB))).toBeLessThan(10_000);
  });
});

describe('creating a stored share', () => {
  it('stores sizes only, in tenant scope, with a 15-day expiry and a per-user lock', async () => {
    const { svc, calls } = build([used(0), { match: /INSERT INTO share_transfers/, result: [{ id: ID, expiresAt: 'later' }] }]);
    const r = await svc.create(U, { id: ID, fileSizes: [100, 2 * SHARE_RECORD_BYTES], manifestBytes: 200 });
    expect(r.id).toBe(ID);
    expect(calls.every((c) => c.scope === 'tenant')).toBe(true);
    expect(calls[0].text).toMatch(/pg_advisory_xact_lock/);
    const insert = calls.find((c) => /INSERT INTO share_transfers/.test(c.text))!;
    expect(insert.values).toContain(15);
    const objects = insert.values.find((v) => typeof v === 'object' && v && 'manifest' in (v as any)) as any;
    expect(objects).toEqual({ manifest: { size: 200 }, 0: { size: 116 }, 1: { size: 2 * SHARE_RECORD_BYTES + 32 } });
  });
  it('rejects a share over 3 GB', async () => {
    const { svc } = build([used(0)]);
    await expect(svc.create(U, { id: ID, fileSizes: [2 * GB, GB + 1], manifestBytes: 10 })).rejects.toThrow(PayloadTooLargeException);
  });
  it('accepts exactly 3 GB', async () => {
    const { svc } = build([used(0), { match: /INSERT/, result: [{ id: ID, expiresAt: 'x' }] }]);
    await expect(svc.create(U, { id: ID, fileSizes: [3 * GB], manifestBytes: 10 })).resolves.toBeTruthy();
  });
  it('rejects a share that would take the user past 20 GB live', async () => {
    const { svc } = build([used(18 * GB)]);
    await expect(svc.create(U, { id: ID, fileSizes: [2 * GB + 1], manifestBytes: 10 })).rejects.toThrow(/2\.0 GB of stored-share space left/);
  });
  it('maps a duplicate id to 409', async () => {
    const { svc } = build([used(0), { match: /INSERT/, result: () => { throw Object.assign(new Error('dup'), { code: '23505' }); } }]);
    await expect(svc.create(U, { id: ID, fileSizes: [1], manifestBytes: 10 })).rejects.toThrow(ConflictException);
  });
});

describe('uploading', () => {
  it('starts one multipart upload per file and signs only valid part numbers', async () => {
    const objects = { manifest: { size: 50 }, 0: { size: encryptedSize(3 * SHARE_PART_BYTES) } };
    const { svc, storage } = build([owned(objects)]);
    const r = await svc.partUrls(U, ID, '0', [1, 2]);
    expect(storage.createMultipartUpload).toHaveBeenCalledWith(`p2p-shares/${U.companyId}/${ID}/0`);
    expect(Object.keys(r.urls)).toEqual(['1', '2']);
    await expect(svc.partUrls(U, ID, '0', [99])).rejects.toThrow(BadRequestException);
  });
  it("refuses another user's share", async () => {
    const { svc } = build([{ match: /FOR UPDATE/, result: [{ id: ID, userId: 'someone-else', status: 'uploading', objects: {} }] }]);
    await expect(svc.partUrls(U, ID, '0', [1])).rejects.toThrow(NotFoundException);
  });
  it('rejects object names other than manifest or a file index (no path tricks)', async () => {
    const { svc } = build();
    await expect(svc.partUrls(U, ID, '../x', [1])).rejects.toThrow(NotFoundException);
  });
  it('deletes an upload whose real size differs from the predicted ciphertext size', async () => {
    const { svc, storage } = build([owned({ 0: { size: 116, upload: 'up-1' } })], 5_000_000);
    await expect(svc.completeObject(U, ID, '0')).rejects.toThrow(/does not match/);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(`p2p-shares/${U.companyId}/${ID}/0`);
  });
  it('marks a correctly sized upload done, and finalize needs every object done', async () => {
    const { svc } = build([owned({ manifest: { size: 50, upload: 'u', done: true }, 0: { size: 116, upload: 'up-1' } })], 116);
    await expect(svc.completeObject(U, ID, '0')).resolves.toEqual({ done: true });
    const { svc: svc2 } = build([owned({ manifest: { size: 50, done: true }, 0: { size: 116 } })]);
    await expect(svc2.finalize(U, ID)).rejects.toThrow(/not finished uploading \(0\)/);
  });
});

describe('public download', () => {
  it('uses the narrow system bypass and returns read URLs for ciphertext only', async () => {
    const { svc, calls } = build([{ match: /FROM share_transfers/, result: [{ id: ID, companyId: U.companyId, status: 'ready', fileCount: 1, objects: { manifest: { size: 5 }, 0: { size: 116 } }, expiresAt: 'x' }] }]);
    const r = await svc.publicDownload(ID) as any;
    expect(calls[0].scope).toBe('system');
    expect(calls[0].text).toMatch(/expires_at > now\(\)/);
    expect(r.files).toEqual([{ url: `https://r2/get/p2p-shares/${U.companyId}/${ID}/0`, size: 116 }]);
  });
  it('says "uploading" without links while the sender is still uploading', async () => {
    const { svc } = build([{ match: /FROM share_transfers/, result: [{ id: ID, status: 'uploading', fileCount: 1, objects: {} }] }]);
    await expect(svc.publicDownload(ID)).resolves.toEqual({ status: 'uploading' });
  });
  it('404s for unknown, expired or malformed ids', async () => {
    const { svc } = build();
    await expect(svc.publicDownload(ID)).rejects.toThrow(NotFoundException);
    await expect(svc.publicDownload('bad')).rejects.toThrow(NotFoundException);
  });
});

describe('expiry cleanup', () => {
  it('deletes expired and abandoned shares across tenants and purges their objects', async () => {
    const { svc, calls, storage } = build([{ match: /UPDATE share_transfers SET status = 'deleted'/, result: [
      { id: ID, companyId: U.companyId, objects: { 0: { size: 1, upload: 'up-9' } } },
    ] }]);
    await expect(svc.cleanup()).resolves.toBe(1);
    expect(calls[0].scope).toBe('system');
    expect(storage.abortMultipartUpload).toHaveBeenCalledWith(`p2p-shares/${U.companyId}/${ID}/0`, 'up-9');
    expect(storage.deletePrefix).toHaveBeenCalledWith(`p2p-shares/${U.companyId}/${ID}/`);
  });
});
