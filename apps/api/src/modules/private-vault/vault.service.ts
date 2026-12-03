import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { AuthenticatedUser } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import type { VaultCreateFolderDto, VaultRegisterFileDto, VaultUpdateFileDto, VaultUpdateFolderDto, VaultUploadUrlDto } from './dto/vault.dto';

export const VAULT_DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB: the single-request ceiling of R2 PUT/copy
export const VAULT_DOWNLOAD_TTL_SECONDS = 120;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export const vaultIncomingKey = (ownerId: string, uuid: string) => `platform-vault-incoming/${ownerId}/${uuid}`;
export const vaultFinalKey = (uuid: string) => `platform-vault/${uuid}`;
export const isVaultIncomingKeyFor = (key: unknown, ownerId: string): key is string =>
  typeof key === 'string' && key.length < 200 && new RegExp(`^platform-vault-incoming/${ownerId}/${UUID}$`, 'i').test(key);

type Owner = Pick<AuthenticatedUser, 'id' | 'email'>;

// Everything here runs only behind PlatformOwnerGuard('hidden') and inside withPlatformOwner(), whose RLS flag the
// vault tables require. Uploaded files are opaque bytes: nothing in this module reads, unpacks, parses or runs
// them (no process-spawning or code-evaluation facility is imported here; asserted in vault.service.spec.ts).
@Injectable()
export class VaultService {
  constructor(private readonly db: DatabaseService, private readonly storage: StorageService, private readonly config: ConfigService) {}

  private num(key: string, fallback: number): number {
    const n = Number(this.config.get<string>(key));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }
  get maxFileBytes() { return this.num('VAULT_MAX_FILE_BYTES', VAULT_DEFAULT_MAX_FILE_BYTES) || VAULT_DEFAULT_MAX_FILE_BYTES; }
  /** 0 = no application-level quota (R2 itself has no fixed capacity). */
  get quotaBytes() { return this.num('VAULT_QUOTA_BYTES', 0); }

  async usage() {
    const [r] = await this.db.withPlatformOwner((sql) => sql`
      SELECT COUNT(*)::int AS files, COALESCE(SUM(size_bytes), 0)::bigint AS bytes_used,
             (SELECT COUNT(*) FROM platform_vault_folders)::int AS folders FROM platform_vault_files`);
    const used = Number(r.bytesUsed);
    return { files: Number(r.files), folders: Number(r.folders), bytesUsed: used, quotaBytes: this.quotaBytes,
      quotaRemainingBytes: this.quotaBytes ? Math.max(0, this.quotaBytes - used) : null, maxFileBytes: this.maxFileBytes, provider: 's3-compatible (R2)' };
  }

  async browse(folderId: string | null) {
    return this.db.withPlatformOwner(async (sql) => {
      const crumbs = folderId ? await sql`
        WITH RECURSIVE up AS (
          SELECT id, parent_id, name, 0 AS depth FROM platform_vault_folders WHERE id = ${folderId}
          UNION ALL SELECT f.id, f.parent_id, f.name, up.depth + 1 FROM platform_vault_folders f JOIN up ON f.id = up.parent_id WHERE up.depth < 50)
        SELECT id, name FROM up ORDER BY depth DESC` : [];
      if (folderId && crumbs.length === 0) throw new NotFoundException('Folder not found.');
      const folders = await sql`
        SELECT f.id, f.name, f.created_at,
          (SELECT COUNT(*) FROM platform_vault_files x WHERE x.folder_id = f.id)::int AS file_count
        FROM platform_vault_folders f WHERE f.parent_id IS NOT DISTINCT FROM ${folderId} ORDER BY lower(f.name)`;
      const files = await sql`
        SELECT id, name, original_filename, mime_type, size_bytes, notes, created_at, updated_at
        FROM platform_vault_files WHERE folder_id IS NOT DISTINCT FROM ${folderId} ORDER BY lower(name)`;
      return { breadcrumbs: crumbs, folders, files };
    });
  }

  // ── folders ──
  /** Every folder with its full path, for the "move to" picker. */
  async listFolders() {
    return this.db.withPlatformOwner((sql) => sql`
      WITH RECURSIVE tree AS (
        SELECT id, parent_id, name, name::text AS path, 0 AS depth FROM platform_vault_folders WHERE parent_id IS NULL
        UNION ALL SELECT f.id, f.parent_id, f.name, tree.path || ' / ' || f.name, tree.depth + 1
        FROM platform_vault_folders f JOIN tree ON f.parent_id = tree.id WHERE tree.depth < 50)
      SELECT id, parent_id, name, path FROM tree ORDER BY lower(path)`);
  }

  async createFolder(o: Owner, dto: VaultCreateFolderDto, ip?: string) {
    const f = await this.db.withPlatformOwner(async (sql) => {
      if (dto.parentId) await this.requireFolder(sql, dto.parentId);
      try {
        const [row] = await sql`INSERT INTO platform_vault_folders (parent_id, name, created_by) VALUES (${dto.parentId ?? null}, ${dto.name.trim()}, ${o.id}) RETURNING id, name, parent_id`;
        return row;
      } catch (e) { throw this.mapUnique(e, 'A folder with this name already exists here.'); }
    });
    await this.audit(o, 'vault.folder_created', 'folder', f.id as string, dto.name.trim(), undefined, ip);
    return f;
  }

  async updateFolder(o: Owner, id: string, dto: VaultUpdateFolderDto, ip?: string) {
    const row = await this.db.withPlatformOwner(async (sql) => {
      const cur = await this.requireFolder(sql, id);
      if (dto.parentId) {
        await this.requireFolder(sql, dto.parentId);
        const [cycle] = await sql`
          WITH RECURSIVE up AS (SELECT id, parent_id FROM platform_vault_folders WHERE id = ${dto.parentId}
            UNION ALL SELECT f.id, f.parent_id FROM platform_vault_folders f JOIN up ON f.id = up.parent_id)
          SELECT 1 AS hit FROM up WHERE id = ${id}`;
        if (cycle) throw new BadRequestException('A folder cannot be moved into itself or one of its own sub-folders.');
      }
      const parent = dto.parentId === undefined ? cur.parentId : dto.parentId;
      try {
        const [r] = await sql`UPDATE platform_vault_folders SET name = ${dto.name?.trim() ?? cur.name}, parent_id = ${parent}, updated_at = now() WHERE id = ${id} RETURNING id, name, parent_id`;
        return r;
      } catch (e) { throw this.mapUnique(e, 'A folder with this name already exists here.'); }
    });
    await this.audit(o, dto.name ? 'vault.folder_renamed' : 'vault.folder_moved', 'folder', id, String(row.name), undefined, ip);
    return row;
  }

  async deleteFolder(o: Owner, id: string, ip?: string) {
    const name = await this.db.withPlatformOwner(async (sql) => {
      const cur = await this.requireFolder(sql, id);
      const [kids] = await sql`SELECT (SELECT COUNT(*) FROM platform_vault_files WHERE folder_id = ${id}) + (SELECT COUNT(*) FROM platform_vault_folders WHERE parent_id = ${id}) AS n`;
      if (Number(kids.n) > 0) throw new ConflictException('Folder is not empty. Move or delete its contents first.');
      await sql`DELETE FROM platform_vault_folders WHERE id = ${id}`;
      return cur.name as string;
    });
    await this.audit(o, 'vault.folder_deleted', 'folder', id, name, undefined, ip);
    return { id, deleted: true };
  }

  // ── files ──
  async getUploadUrl(o: Owner, dto: VaultUploadUrlDto) {
    if (dto.declaredSizeBytes && dto.declaredSizeBytes > this.maxFileBytes) throw new BadRequestException('File exceeds the Vault per-file limit.');
    if (this.quotaBytes && dto.declaredSizeBytes) {
      const u = await this.usage();
      if (u.bytesUsed + dto.declaredSizeBytes > this.quotaBytes) throw new BadRequestException('This upload would exceed the Vault storage quota.');
    }
    const key = vaultIncomingKey(o.id, randomUUID());
    // Content-Type is pinned: the object is stored as opaque bytes and served back as an attachment.
    const url = await this.storage.getUploadUrl(key, 'application/octet-stream', this.maxFileBytes);
    return { ...url, contentType: 'application/octet-stream', maxSizeBytes: this.maxFileBytes };
  }

  async registerFile(o: Owner, dto: VaultRegisterFileDto, ip?: string) {
    if (!isVaultIncomingKeyFor(dto.storageKey, o.id)) throw new ForbiddenException({ code: 'STORAGE_KEY_NOT_OWNED', message: 'Not found.' });
    const size = await this.storage.getObjectSize(dto.storageKey);
    if (size === null) throw new BadRequestException('Uploaded file not found. Complete the upload before registering it.');
    if (size > this.maxFileBytes) { await this.storage.deleteIfExists(dto.storageKey); throw new BadRequestException('Uploaded file exceeds the Vault per-file limit and was removed.'); }
    if (this.quotaBytes && (await this.usage()).bytesUsed + size > this.quotaBytes) {
      await this.storage.deleteIfExists(dto.storageKey);
      throw new BadRequestException('This upload would exceed the Vault storage quota and was removed.');
    }
    const key = vaultFinalKey(randomUUID());
    await this.storage.copy(dto.storageKey, key);
    await this.storage.deleteIfExists(dto.storageKey);
    const name = (dto.name ?? dto.originalFilename).trim();
    try {
      const f = await this.db.withPlatformOwner(async (sql) => {
        if (dto.folderId) await this.requireFolder(sql, dto.folderId);
        try {
          const [row] = await sql`
            INSERT INTO platform_vault_files (folder_id, name, original_filename, mime_type, size_bytes, storage_key, notes, uploaded_by)
            VALUES (${dto.folderId ?? null}, ${name}, ${dto.originalFilename}, 'application/octet-stream', ${size}, ${key}, ${dto.notes ?? null}, ${o.id})
            RETURNING id, name, original_filename, size_bytes, folder_id, created_at`;
          return row;
        } catch (e) { throw this.mapUnique(e, 'A file with this name already exists in this folder.'); }
      });
      await this.audit(o, 'vault.uploaded', 'file', f.id as string, name, { sizeBytes: size }, ip);
      return f;
    } catch (err) { await this.storage.deleteIfExists(key); throw err; }
  }

  async updateFile(o: Owner, id: string, dto: VaultUpdateFileDto, ip?: string) {
    const f = await this.db.withPlatformOwner(async (sql) => {
      const [cur] = await sql`SELECT * FROM platform_vault_files WHERE id = ${id}`;
      if (!cur) throw new NotFoundException('File not found.');
      if (dto.folderId) await this.requireFolder(sql, dto.folderId);
      const folder = dto.folderId === undefined ? cur.folderId : dto.folderId;
      try {
        const [r] = await sql`UPDATE platform_vault_files SET name = ${dto.name?.trim() ?? cur.name}, notes = ${dto.notes ?? cur.notes}, folder_id = ${folder}, updated_at = now() WHERE id = ${id} RETURNING id, name, folder_id, notes`;
        return { r, renamed: dto.name !== undefined && dto.name.trim() !== cur.name, moved: dto.folderId !== undefined && dto.folderId !== cur.folderId };
      } catch (e) { throw this.mapUnique(e, 'A file with this name already exists in this folder.'); }
    });
    await this.audit(o, f.renamed ? 'vault.renamed' : f.moved ? 'vault.moved' : 'vault.updated', 'file', id, String(f.r.name), undefined, ip);
    return f.r;
  }

  async downloadUrl(o: Owner, id: string, ip?: string) {
    const [f] = await this.db.withPlatformOwner((sql) => sql`SELECT name, original_filename, storage_key FROM platform_vault_files WHERE id = ${id}`);
    if (!f) throw new NotFoundException('File not found.');
    const url = await this.storage.getDownloadUrl(f.storageKey as string, f.originalFilename as string, VAULT_DOWNLOAD_TTL_SECONDS);
    await this.audit(o, 'vault.downloaded', 'file', id, f.name as string, undefined, ip);
    return { url, expiresInSeconds: VAULT_DOWNLOAD_TTL_SECONDS, filename: f.originalFilename };
  }

  async deleteFile(o: Owner, id: string, ip?: string) {
    const [f] = await this.db.withPlatformOwner((sql) => sql`SELECT name, storage_key FROM platform_vault_files WHERE id = ${id}`);
    if (!f) throw new NotFoundException('File not found.');
    await this.storage.delete(f.storageKey as string); // object first: a failure leaves the row, so nothing is orphaned silently
    await this.db.withPlatformOwner((sql) => sql`DELETE FROM platform_vault_files WHERE id = ${id}`);
    await this.audit(o, 'vault.deleted', 'file', id, f.name as string, undefined, ip);
    return { id, deleted: true };
  }

  async auditTrail(limit = 200) {
    return this.db.withPlatformOwner((sql) => sql`
      SELECT id, user_email, action, resource_type, resource_label, metadata, occurred_at FROM platform_vault_audit ORDER BY occurred_at DESC LIMIT ${Math.min(limit, 500)}`);
  }

  // ── helpers ──
  private async requireFolder(sql: TransactionSql, id: string) {
    const [f] = await sql`SELECT id, parent_id, name FROM platform_vault_folders WHERE id = ${id}`;
    if (!f) throw new NotFoundException('Folder not found.');
    return f as { id: string; parentId: string | null; name: string };
  }
  private mapUnique(e: unknown, message: string): Error {
    return (e as { code?: string })?.code === '23505' ? new ConflictException(message) : (e as Error);
  }
  private async audit(o: Owner, action: string, type: string, id: string, label: string, metadata?: Record<string, unknown>, ip?: string) {
    await this.db.withPlatformOwner((sql) => sql`
      INSERT INTO platform_vault_audit (user_id, user_email, action, resource_type, resource_id, resource_label, metadata, ip_address)
      VALUES (${o.id}, ${o.email}, ${action}, ${type}, ${id}, ${label.slice(0, 500)}, ${metadata ? JSON.stringify(metadata) : null}, ${ip && /^[0-9a-f:.]+$/i.test(ip) ? ip : null})`);
  }
}
