/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ExecutionContext */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { VaultService, vaultFinalKey, vaultIncomingKey, isVaultIncomingKeyFor } from './vault.service';
import { VaultController } from './vault.controller';
import { PlatformOwnerGuard, PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
import { makeFakeDb, FakeRule } from '../../test-utils/fake-db';

const OWNER = { id: '22222222-2222-4222-8222-222222222222', email: 'owner@example.test' } as any;
const UP = '44444444-4444-4444-8444-444444444444';
const INCOMING = vaultIncomingKey(OWNER.id, UP);

function build(env: Record<string, string> = {}, rules: FakeRule[] = [], size: number | null = 5000) {
  const { db, calls } = makeFakeDb([
    ...rules,
    { match: /INSERT INTO platform_vault_files/, result: [{ id: 'f1', name: 'x' }] },
    { match: /COUNT\(\*\)::int AS files/, result: [{ files: 2, bytesUsed: '1000', folders: 1 }] },
  ]);
  const storage = {
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://r2/put' }), getObjectSize: jest.fn().mockResolvedValue(size),
    copy: jest.fn().mockResolvedValue(undefined), deleteIfExists: jest.fn().mockResolvedValue(undefined), delete: jest.fn().mockResolvedValue(undefined),
    getDownloadUrl: jest.fn().mockResolvedValue('https://r2/get'),
  };
  return { svc: new VaultService(db, storage as any, { get: (k: string) => env[k] } as any), calls, storage };
}

describe('Private Vault: every database touch is in the platform-owner scope, never tenant scope', () => {
  it('upload, rename, download, delete, folders and audit all run under withPlatformOwner', async () => {
    const { svc, calls } = build({}, [
      { match: /SELECT \* FROM platform_vault_files/, result: [{ id: 'f1', name: 'old', folderId: null, notes: null }] },
      { match: /UPDATE platform_vault_files/, result: [{ id: 'f1', name: 'new', folderId: null }] },
      { match: /SELECT name, original_filename, storage_key/, result: [{ name: 'n', originalFilename: 'n.exe', storageKey: 'platform-vault/a' }] },
      { match: /SELECT name, storage_key/, result: [{ name: 'n', storageKey: 'platform-vault/a' }] },
      { match: /FROM platform_vault_folders WHERE id/, result: [{ id: 'd1', parentId: null, name: 'Folder' }] },
      { match: /SELECT \(SELECT COUNT/, result: [{ n: 0 }] },
      { match: /INSERT INTO platform_vault_folders/, result: [{ id: 'd2', name: 'GIS', parentId: null }] },
    ]);
    await svc.registerFile(OWNER, { storageKey: INCOMING, originalFilename: 'Setup.exe' });
    await svc.updateFile(OWNER, 'f1', { name: 'new' });
    await svc.downloadUrl(OWNER, 'f1');
    await svc.deleteFile(OWNER, 'f1');
    await svc.createFolder(OWNER, { name: 'GIS' });
    await svc.deleteFolder(OWNER, 'd1');
    expect(calls.length).toBeGreaterThan(8);
    expect(calls.every((c) => c.scope === 'owner')).toBe(true);
  });
});

describe('Private Vault: upload workflow', () => {
  it('upload URL is pinned to octet-stream under an owner-scoped temporary prefix', async () => {
    const { svc, storage } = build();
    const r = await svc.getUploadUrl(OWNER, { filename: 'ArcGIS.exe' });
    expect(r.contentType).toBe('application/octet-stream');
    expect(storage.getUploadUrl.mock.calls[0][0]).toBe(storage.getUploadUrl.mock.calls[0][0].replace(/.*/, (k: string) => k)); // shape asserted below
    expect(storage.getUploadUrl.mock.calls[0][0]).toMatch(new RegExp(`^platform-vault-incoming/${OWNER.id}/[0-9a-f-]{36}$`));
    expect(storage.getUploadUrl.mock.calls[0][1]).toBe('application/octet-stream');
  });
  it('accepts installers and any file type (stored, never executed) and promotes to a final platform-vault key', async () => {
    const { svc, storage } = build();
    await svc.registerFile(OWNER, { storageKey: INCOMING, originalFilename: 'Setup.msi' });
    expect(storage.copy.mock.calls[0][1]).toMatch(/^platform-vault\/[0-9a-f-]{36}$/);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(INCOMING);
  });
  it('rejects keys that are not this owner\'s temporary keys, without touching storage', async () => {
    const { svc, storage } = build();
    for (const k of [vaultFinalKey(UP), `platform-vault-incoming/other/${UP}`, `${OWNER.id}/library/${UP}.pdf`, `platform-vault-incoming/${OWNER.id}/../${UP}`]) {
      await expect(svc.registerFile(OWNER, { storageKey: k, originalFilename: 'a.bin' })).rejects.toThrow(ForbiddenException);
    }
    expect(storage.copy).not.toHaveBeenCalled(); expect(storage.deleteIfExists).not.toHaveBeenCalled();
    expect(isVaultIncomingKeyFor(INCOMING, OWNER.id)).toBe(true);
  });
  it('enforces the per-file limit and the optional quota on real stored size, removing the rejected object', async () => {
    const tooBig = build({ VAULT_MAX_FILE_BYTES: '1000' }, [], 5000);
    await expect(tooBig.svc.registerFile(OWNER, { storageKey: INCOMING, originalFilename: 'a.bin' })).rejects.toThrow(BadRequestException);
    expect(tooBig.storage.deleteIfExists).toHaveBeenCalledWith(INCOMING);
    const overQuota = build({ VAULT_QUOTA_BYTES: '5500' }, [], 5000); // 1000 used + 5000 > 5500
    await expect(overQuota.svc.registerFile(OWNER, { storageKey: INCOMING, originalFilename: 'a.bin' })).rejects.toThrow(/quota/);
    await expect(build({ VAULT_QUOTA_BYTES: '5500' }).svc.getUploadUrl(OWNER, { filename: 'a', declaredSizeBytes: 9000 })).rejects.toThrow(/quota/);
  });
  it('reports storage consumption', async () => {
    const u = await build({ VAULT_QUOTA_BYTES: '4000' }).svc.usage();
    expect(u).toMatchObject({ files: 2, folders: 1, bytesUsed: 1000, quotaBytes: 4000, quotaRemainingBytes: 3000 });
  });
  it('maps duplicate names to 409 and refuses to delete a non-empty folder', async () => {
    const dup = build({}, [{ match: /INSERT INTO platform_vault_files/, result: () => { throw Object.assign(new Error('dup'), { code: '23505' }); } }]);
    await expect(dup.svc.registerFile(OWNER, { storageKey: INCOMING, originalFilename: 'a.bin' })).rejects.toThrow(ConflictException);
    expect(dup.storage.deleteIfExists).toHaveBeenCalledWith(expect.stringMatching(/^platform-vault\//)); // its own promoted copy is cleaned up
    const nonEmpty = build({}, [{ match: /FROM platform_vault_folders WHERE id/, result: [{ id: 'd', name: 'D' }] }, { match: /SELECT \(SELECT COUNT/, result: [{ n: 3 }] }]);
    await expect(nonEmpty.svc.deleteFolder(OWNER, 'd')).rejects.toThrow(ConflictException);
  });
});

describe('Private Vault: downloads and audit', () => {
  it('download URL is a short-lived attachment and is audited in the owner-only trail (not audit_log)', async () => {
    const { svc, calls, storage } = build({}, [{ match: /SELECT name, original_filename, storage_key/, result: [{ name: 'n', originalFilename: 'n.exe', storageKey: 'platform-vault/a' }] }]);
    const r = await svc.downloadUrl(OWNER, 'f1', '203.0.113.9');
    expect(r.expiresInSeconds).toBe(120);
    expect(storage.getDownloadUrl).toHaveBeenCalledWith('platform-vault/a', 'n.exe', 120);
    expect(calls.some((c) => /INSERT INTO platform_vault_audit/.test(c.text))).toBe(true);
    expect(calls.some((c) => /audit_log/.test(c.text) && !/platform_vault_audit/.test(c.text))).toBe(false);
  });
});

describe('Private Vault: no route is reachable by anyone but the verified owner', () => {
  it('the controller is class-level guarded and hidden (404) for non-owners', () => {
    expect(Reflect.getMetadata('__guards__', VaultController)).toContain(PlatformOwnerGuard);
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, VaultController)).toBe('hidden');
  });
  it('every route handler exists under the guarded class (nothing is registered outside it)', () => {
    const proto = VaultController.prototype as any;
    const handlers = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor' && Reflect.getMetadata(METHOD_METADATA, proto[n]) !== undefined);
    expect(handlers.length).toBeGreaterThanOrEqual(11);
    for (const h of handlers) expect(Reflect.getMetadata(PATH_METADATA, proto[h])).toBeDefined();
  });
});

describe('Private Vault: files are never executed server-side', () => {
  it('no module code imports process-spawning or code-evaluation facilities, or reads/unpacks stored objects', () => {
    const dirs = [__dirname, join(__dirname, '../engineering-library')];
    const banned = /child_process|node:vm|require\(['"]vm['"]\)|from ['"]vm['"]|\beval\(|new Function\(|worker_threads|\bexecSync\b|\bspawn\(|\bexecFile\b|adm-zip|unzipper|yauzl|tar-stream/;
    for (const d of dirs) {
      for (const f of readdirSync(d).filter((x) => x.endsWith('.ts') && !x.endsWith('.spec.ts'))) {
        expect({ file: f, hit: banned.test(readFileSync(join(d, f), 'utf8')) }).toEqual({ file: f, hit: false });
      }
    }
  });
  it('bytes are only ever handed to the client through presigned URLs; the service never downloads an object body', () => {
    const src = readFileSync(join(__dirname, 'vault.service.ts'), 'utf8');
    expect(src).not.toMatch(/storage\.download\(|storage\.upload\(/);
  });
});
