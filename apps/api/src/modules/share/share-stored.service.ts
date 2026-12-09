import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AuthenticatedUser } from '@engineeringos/types';
import type { TransactionSql } from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import {
  SHARE_MAX_SHARE_BYTES, SHARE_PART_BYTES, SHARE_STALE_UPLOAD_HOURS, SHARE_TTL_DAYS, SHARE_USER_QUOTA_BYTES,
  SHARE_ID_RE, encryptedSize, partCount, shareObjectPrefix,
} from './share.constants';
import type { CreateStoredShareDto } from './dto/share.dto';

type ObjectState = { size: number; upload?: string; done?: boolean };
type Objects = Record<string, ObjectState>;
type Owner = Pick<AuthenticatedUser, 'id' | 'companyId'>;

const OBJECT_RE = /^(manifest|\d{1,3})$/;
export const READ_URL_TTL_SECONDS = 6 * 3600; // long enough to download 3 GB on a slow line

// Stored ("keep link working after I close this tab") shares. The browser
// encrypts every file with the key from the link's #fragment before upload,
// so objects under p2p-shares/ are ciphertext this service cannot read, and
// this table holds sizes and lifecycle only (no file names). Creating and
// managing a stored share needs a signed-in user; downloading needs only the
// link, exactly like a document share link.
@Injectable()
export class ShareStoredService {
  private readonly logger = new Logger(ShareStoredService.name);
  constructor(private readonly db: DatabaseService, private readonly storage: StorageService) {}

  private key(companyId: string, id: string, obj: string) {
    return `${shareObjectPrefix(companyId, id)}${obj}`;
  }

  async usage(u: Owner) {
    const [r] = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT COALESCE(SUM(total_bytes), 0)::bigint AS used FROM share_transfers
      WHERE user_id = ${u.id} AND status <> 'deleted' AND expires_at > now()`);
    const used = Number(r.used);
    return { usedBytes: used, quotaBytes: SHARE_USER_QUOTA_BYTES, maxShareBytes: SHARE_MAX_SHARE_BYTES, ttlDays: SHARE_TTL_DAYS };
  }

  async list(u: Owner) {
    const rows = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT id, status, file_count, total_bytes, created_at, expires_at FROM share_transfers
      WHERE user_id = ${u.id} AND status <> 'deleted' AND expires_at > now() ORDER BY created_at DESC LIMIT 200`);
    return {
      shares: rows.map((r) => ({ id: r.id, status: r.status, fileCount: r.fileCount, totalBytes: Number(r.totalBytes), createdAt: r.createdAt, expiresAt: r.expiresAt })),
      usage: await this.usage(u),
    };
  }

  async create(u: Owner, dto: CreateStoredShareDto) {
    const total = dto.fileSizes.reduce((s, n) => s + n, 0);
    if (total > SHARE_MAX_SHARE_BYTES) {
      throw new PayloadTooLargeException(`A stored share can hold up to ${SHARE_MAX_SHARE_BYTES / 1024 ** 3} GB. Send larger files live instead.`);
    }
    const objects: Objects = { manifest: { size: dto.manifestBytes } };
    dto.fileSizes.forEach((n, i) => { objects[String(i)] = { size: encryptedSize(n) }; });

    return this.db.withTenant(u.companyId, async (sql) => {
      // Serialise this user's creates so two parallel requests can't both pass the quota check.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${'share-quota:' + u.id}))`;
      const [q] = await sql`
        SELECT COALESCE(SUM(total_bytes), 0)::bigint AS used FROM share_transfers
        WHERE user_id = ${u.id} AND status <> 'deleted' AND expires_at > now()`;
      if (Number(q.used) + total > SHARE_USER_QUOTA_BYTES) {
        const freeGb = Math.max(0, (SHARE_USER_QUOTA_BYTES - Number(q.used)) / 1024 ** 3).toFixed(1);
        throw new PayloadTooLargeException(`You have ${freeGb} GB of stored-share space left (20 GB in total). Delete an older share or send this one live.`);
      }
      try {
        const [row] = await sql`
          INSERT INTO share_transfers (id, company_id, user_id, file_count, total_bytes, objects, expires_at)
          VALUES (${dto.id}, ${u.companyId}, ${u.id}, ${dto.fileSizes.length}, ${total}, ${sql.json(objects)},
                  now() + make_interval(days => ${SHARE_TTL_DAYS}))
          RETURNING id, expires_at`;
        return { id: row.id as string, expiresAt: row.expiresAt, partBytes: SHARE_PART_BYTES };
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ConflictException('A share with this id already exists.');
        throw e;
      }
    });
  }

  /** Presigned PUT URLs for some parts of one object, starting its multipart upload on first use. */
  async partUrls(u: Owner, id: string, obj: string, partNumbers: number[]) {
    this.assertIds(id, obj);
    return this.db.withTenant(u.companyId, async (sql) => {
      const row = await this.lockOwned(sql, u, id);
      if (row.status !== 'uploading') throw new ConflictException('This share is no longer accepting uploads.');
      const objects = row.objects as Objects;
      const o = objects[obj];
      if (!o) throw new NotFoundException('No such file in this share.');
      if (o.done) throw new ConflictException('This file is already uploaded.');
      const parts = partCount(o.size);
      if (partNumbers.some((n) => n > parts)) throw new BadRequestException(`This file has ${parts} parts.`);
      const key = this.key(u.companyId, id, obj);
      if (!o.upload) {
        o.upload = await this.storage.createMultipartUpload(key);
        await sql`UPDATE share_transfers SET objects = ${sql.json(objects)} WHERE id = ${id}`;
      }
      const urls: Record<number, string> = {};
      for (const n of partNumbers) urls[n] = await this.storage.getUploadPartUrl(key, o.upload, n);
      return { partCount: parts, partBytes: SHARE_PART_BYTES, urls };
    });
  }

  async completeObject(u: Owner, id: string, obj: string) {
    this.assertIds(id, obj);
    return this.db.withTenant(u.companyId, async (sql) => {
      const row = await this.lockOwned(sql, u, id);
      const objects = row.objects as Objects;
      const o = objects[obj];
      if (!o?.upload) throw new BadRequestException('Nothing has been uploaded for this file.');
      if (o.done) return { done: true };
      const key = this.key(u.companyId, id, obj);
      await this.storage.completeMultipartUpload(key, o.upload);
      // The presigned part URLs can't limit what the browser sends; the real
      // size is checked against the size this layout predicts.
      const actual = await this.storage.getObjectSize(key);
      if (actual !== o.size) {
        await this.storage.deleteIfExists(key);
        delete o.upload;
        await sql`UPDATE share_transfers SET objects = ${sql.json(objects)} WHERE id = ${id}`;
        throw new BadRequestException(`Uploaded size ${actual ?? 0} does not match the expected ${o.size} bytes.`);
      }
      o.done = true;
      await sql`UPDATE share_transfers SET objects = ${sql.json(objects)} WHERE id = ${id}`;
      return { done: true };
    });
  }

  async finalize(u: Owner, id: string) {
    this.assertIds(id);
    return this.db.withTenant(u.companyId, async (sql) => {
      const row = await this.lockOwned(sql, u, id);
      if (row.status === 'ready') return { id, status: 'ready', expiresAt: row.expiresAt };
      if (row.status !== 'uploading') throw new ConflictException('This share was deleted.');
      const missing = Object.entries(row.objects as Objects).filter(([, o]) => !o.done).map(([k]) => k);
      if (missing.length) throw new ConflictException(`Some files have not finished uploading (${missing.join(', ')}).`);
      await sql`UPDATE share_transfers SET status = 'ready' WHERE id = ${id}`;
      return { id, status: 'ready', expiresAt: row.expiresAt };
    });
  }

  async remove(u: Owner, id: string) {
    this.assertIds(id);
    const row = await this.db.withTenant(u.companyId, async (sql) => {
      const r = await this.lockOwned(sql, u, id);
      await sql`UPDATE share_transfers SET status = 'deleted', deleted_at = now() WHERE id = ${id}`;
      return r;
    });
    await this.purgeObjects(u.companyId, id, row.objects as Objects);
    return { id, deleted: true };
  }

  /**
   * Public: anyone holding the link. Returns presigned read URLs for the
   * ciphertext; without the #fragment key they are useless. Looked up with
   * the narrow system bypass because no company is known from a link, the
   * same as document/RFI share-token lookups.
   */
  async publicDownload(id: string) {
    if (!SHARE_ID_RE.test(id)) throw new NotFoundException('This share was not found or has expired.');
    const [row] = await this.db.withSystemBypass((sql) => sql`
      SELECT id, company_id, status, file_count, objects, expires_at FROM share_transfers
      WHERE id = ${id} AND status <> 'deleted' AND expires_at > now()`);
    if (!row) throw new NotFoundException('This share was not found or has expired.');
    if (row.status === 'uploading') return { status: 'uploading' as const };
    const companyId = row.companyId as string;
    const objects = row.objects as Objects;
    const files: { url: string; size: number }[] = [];
    for (let i = 0; i < Number(row.fileCount); i++) {
      files.push({ url: await this.storage.getReadUrl(this.key(companyId, id, String(i)), READ_URL_TTL_SECONDS), size: objects[String(i)].size });
    }
    return {
      status: 'ready' as const,
      expiresAt: row.expiresAt,
      manifestUrl: await this.storage.getReadUrl(this.key(companyId, id, 'manifest'), READ_URL_TTL_SECONDS),
      files,
    };
  }

  /** Hourly: remove expired shares and uploads abandoned part-way. Cross-tenant by design. */
  @Cron('17 * * * *')
  async cleanup(): Promise<number> {
    const rows = await this.db.withSystemBypass((sql) => sql`
      UPDATE share_transfers SET status = 'deleted', deleted_at = now()
      WHERE status <> 'deleted'
        AND (expires_at <= now()
             OR (status = 'uploading' AND created_at < now() - make_interval(hours => ${SHARE_STALE_UPLOAD_HOURS})))
      RETURNING id, company_id, objects`);
    for (const r of rows) {
      try {
        await this.purgeObjects(r.companyId as string, r.id as string, r.objects as Objects);
      } catch (err) {
        this.logger.warn(`Could not purge stored share ${r.id as string}`, err as Error);
      }
    }
    if (rows.length) this.logger.log(`Removed ${rows.length} expired or abandoned stored share(s)`);
    return rows.length;
  }

  private async purgeObjects(companyId: string, id: string, objects: Objects) {
    for (const [obj, o] of Object.entries(objects)) {
      if (o.upload && !o.done) await this.storage.abortMultipartUpload(this.key(companyId, id, obj), o.upload);
    }
    await this.storage.deletePrefix(shareObjectPrefix(companyId, id));
  }

  private async lockOwned(sql: TransactionSql, u: Owner, id: string) {
    const [row] = await sql`
      SELECT id, user_id, status, objects, expires_at FROM share_transfers
      WHERE id = ${id} AND status <> 'deleted' FOR UPDATE`;
    if (!row || row.userId !== u.id) throw new NotFoundException('Share not found.');
    return row;
  }

  private assertIds(id: string, obj?: string) {
    if (!SHARE_ID_RE.test(id)) throw new NotFoundException('Share not found.');
    if (obj !== undefined && !OBJECT_RE.test(obj)) throw new NotFoundException('No such file in this share.');
  }
}
