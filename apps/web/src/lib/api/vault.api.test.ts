import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));
vi.mock('./storage-upload', () => ({ putToStorage: vi.fn(), asPercent: vi.fn((cb) => (cb ? 'pct-adapter' : undefined)) }));

import { apiDelete, apiGet, apiPatch, apiPost } from './client';
import { putToStorage } from './storage-upload';
import * as vault from './vault.api';

beforeEach(() => vi.clearAllMocks());

describe('vault.api', () => {
  it('browses with and without a folder', async () => {
    await vault.browseVault();
    expect(apiGet).toHaveBeenLastCalledWith('/vault/browse', { params: undefined });
    await vault.browseVault('f1');
    expect(apiGet).toHaveBeenLastCalledWith('/vault/browse', { params: { folderId: 'f1' } });
    await vault.getVaultUsage();
    expect(apiGet).toHaveBeenLastCalledWith('/vault/usage');
    await vault.listVaultFolders();
    expect(apiGet).toHaveBeenLastCalledWith('/vault/folders');
    await vault.getVaultAudit();
    expect(apiGet).toHaveBeenLastCalledWith('/vault/audit');
  });

  it('creates, renames, moves and deletes folders and files', async () => {
    await vault.createVaultFolder('Contracts', 'root');
    expect(apiPost).toHaveBeenLastCalledWith('/vault/folders', { name: 'Contracts', parentId: 'root' });
    await vault.updateVaultFolder('f1', { parentId: null });
    expect(apiPatch).toHaveBeenLastCalledWith('/vault/folders/f1', { parentId: null });
    await vault.deleteVaultFolder('f1');
    expect(apiDelete).toHaveBeenLastCalledWith('/vault/folders/f1');
    await vault.updateVaultFile('x1', { notes: 'signed' });
    expect(apiPatch).toHaveBeenLastCalledWith('/vault/files/x1', { notes: 'signed' });
    await vault.deleteVaultFile('x1');
    expect(apiDelete).toHaveBeenLastCalledWith('/vault/files/x1');
  });

  it('uploads through a presigned URL then registers the file', async () => {
    vi.mocked(apiPost)
      .mockResolvedValueOnce({ uploadUrl: 'https://s3/put', storageKey: 'k/1', contentType: 'application/pdf' })
      .mockResolvedValueOnce({ id: 'file-1' });
    const file = new File(['abc'], 'contract.pdf', { type: 'application/pdf' });
    const onProgress = vi.fn();
    await expect(vault.uploadVaultFile(file, 'f1', onProgress)).resolves.toEqual({ id: 'file-1' });
    expect(apiPost).toHaveBeenNthCalledWith(1, '/vault/upload-url', { filename: 'contract.pdf', declaredSizeBytes: 3 });
    expect(putToStorage).toHaveBeenCalledWith('https://s3/put', file, { contentType: 'application/pdf', onProgress: 'pct-adapter' });
    expect(apiPost).toHaveBeenNthCalledWith(2, '/vault/files', { storageKey: 'k/1', originalFilename: 'contract.pdf', folderId: 'f1' });
  });

  it('fetches a signed URL for downloads', async () => {
    vi.mocked(apiGet).mockResolvedValue({ url: 'https://signed/x', filename: 'x.pdf' });
    await expect(vault.getVaultFileUrl('x1')).resolves.toEqual({ url: 'https://signed/x', filename: 'x.pdf' });
    expect(apiGet).toHaveBeenCalledWith('/vault/files/x1/download-url');
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { ...original, assign }, configurable: true });
    try {
      await vault.downloadVaultFile('x1');
      expect(assign).toHaveBeenCalledWith('https://signed/x');
    } finally {
      Object.defineProperty(window, 'location', { value: original, configurable: true });
    }
  });
});
