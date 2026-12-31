import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { TransactionSql } from 'postgres';
import {
  normaliseOwnerProfile, toPublicOwnerProfile, emptyOwnerProfile, ownerProfileImageIds, isOwnerImageId, OWNER_PROFILE_LIMITS,
  type AuthenticatedUser, type OwnerProfileAdminView, type OwnerProfileContent, type OwnerProfilePublicView,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { errorMessage } from '../../common/exceptions/error-message';

export type OwnerProfileFileKind = 'photo' | 'cv';
/** Upload kinds: the photo and CV slots, plus site pictures (project images, a second portrait) kept by id. */
export type OwnerProfileUploadKind = OwnerProfileFileKind | 'image';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const ownerProfileIncomingKey = (kind: OwnerProfileUploadKind, ownerId: string, uuid: string) => `owner-profile-incoming/${kind}/${ownerId}/${uuid}`;
export const ownerProfileFinalKey = (kind: OwnerProfileUploadKind, uuid: string) => `owner-profile/${kind}/${uuid}`;
export const isOwnerProfileIncomingKeyFor = (key: unknown, kind: OwnerProfileUploadKind, ownerId: string): key is string =>
  typeof key === 'string' && key.length < 200 && new RegExp(`^owner-profile-incoming/${kind}/${ownerId}/${UUID}$`, 'i').test(key);

/** Only these file types are accepted, checked on the stored bytes, never on the name or a browser header. */
export function sniffOwnerProfileFile(kind: OwnerProfileUploadKind, head: Buffer): string | null {
  if (kind === 'cv') return head.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf' : null;
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export const OWNER_PROFILE_FILE_LIMIT: Record<OwnerProfileUploadKind, number> = {
  photo: OWNER_PROFILE_LIMITS.photoBytes, cv: OWNER_PROFILE_LIMITS.cvBytes, image: OWNER_PROFILE_LIMITS.photoBytes,
};

interface Row {
  draft: unknown;
  published: unknown;
  photoKey: string | null;
  cvKey: string | null;
  cvSizeBytes: string | number | null;
  publishedPhotoKey: string | null;
  publishedCvKey: string | null;
  publishedAt: Date | string | null;
  updatedAt: Date | string | null;
}

type Owner = Pick<AuthenticatedUser, 'id' | 'email' | 'companyRole'>;
/** Postgres "undefined_table": migration 141 has not been released on this database. */
export const isMissingTable = (err: unknown) => (err as { code?: string } | null)?.code === '42P01';
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * Owner profile (About the Developer). Owner routes run only behind PlatformOwnerGuard('hidden') and inside
 * withPlatformOwner(), whose RLS flag the tables require. The public read runs inside withSystemBypass(), which the
 * table allows for SELECT only, and returns the published snapshot through toPublicOwnerProfile() and nothing else.
 */
@Injectable()
export class OwnerProfileService {
  private readonly logger = new Logger(OwnerProfileService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly access: ProjectAccessService,
  ) {}

  /** OWNER_PROFILE_PUBLIC=true opens the public route. Default (unset): the public route answers 404. */
  get publicRouteOn(): boolean {
    return (this.config.get<string>('OWNER_PROFILE_PUBLIC') ?? '').trim().toLowerCase() === 'true';
  }

  /** The owner scope, with a clear answer instead of a 500 while migration 141 is held. */
  private async ownerTx<T>(fn: (sql: TransactionSql) => Promise<T>): Promise<T> {
    try {
      return await this.db.withPlatformOwner(fn);
    } catch (err) {
      if (isMissingTable(err)) throw new ConflictException({ code: 'OWNER_PROFILE_NOT_RELEASED', message: 'Saving opens once migration 141 is released. The preview works now.' });
      throw err;
    }
  }

  private async row(): Promise<Row | null> {
    const rows = await this.db.withPlatformOwner((sql) => sql`SELECT * FROM owner_profile WHERE id = 1`);
    return (rows[0] as Row | undefined) ?? null;
  }

  private view(o: Owner, r: Row | null, storageReady = true): OwnerProfileAdminView {
    const draft = r ? normaliseOwnerProfile(r.draft) : emptyOwnerProfile();
    const published = r?.published ? normaliseOwnerProfile(r.published) : null;
    const filesChanged = !!r && (r.photoKey !== r.publishedPhotoKey || r.cvKey !== r.publishedCvKey);
    return {
      draft,
      hasPhoto: !!r?.photoKey,
      hasCv: !!r?.cvKey,
      cvSizeBytes: r?.cvSizeBytes == null ? null : Number(r.cvSizeBytes),
      published: !!published,
      publishedAt: published ? iso(r!.publishedAt) : null,
      updatedAt: iso(r?.updatedAt ?? null),
      unpublishedChanges: !!published && (JSON.stringify(published) !== JSON.stringify(draft) || filesChanged),
      publicRouteOn: this.publicRouteOn,
      storageReady,
      identity: {
        platform: 'M4OS',
        accessLevel: 'Platform Owner',
        companyRole: o.companyRole ?? null,
        allProjects: this.access.hasAllProjectsAccess(o.companyRole),
        assignedBy: 'server_configuration',
      },
    };
  }

  async get(o: Owner): Promise<OwnerProfileAdminView> {
    try {
      return this.view(o, await this.row());
    } catch (err) {
      // While migration 141 is held the table does not exist: show the editor and preview with the starting draft.
      if (isMissingTable(err)) return this.view(o, null, false);
      throw err;
    }
  }

  async saveDraft(o: Owner, content: unknown, ip?: string): Promise<OwnerProfileAdminView> {
    const draft = normaliseOwnerProfile(content);
    await this.ownerTx((sql) => sql`
      INSERT INTO owner_profile (id, draft, updated_by, updated_at) VALUES (1, ${sql.json(draft as never)}, ${o.id}, now())
      ON CONFLICT (id) DO UPDATE SET draft = EXCLUDED.draft, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    await this.audit(o, 'owner_profile.draft_saved', { experience: draft.experience.length, expertise: draft.expertise.length }, ip);
    return this.get(o);
  }

  async uploadUrl(o: Owner, kind: OwnerProfileUploadKind) {
    await this.ownerTx((sql) => sql`SELECT 1 FROM owner_profile LIMIT 1`); // refuses clearly while migration 141 is held
    const key = ownerProfileIncomingKey(kind, o.id, randomUUID());
    // Content-Type is pinned to opaque bytes; the real type is checked on the stored bytes when the upload is confirmed.
    const url = await this.storage.getUploadUrl(key, 'application/octet-stream', OWNER_PROFILE_FILE_LIMIT[kind]);
    return { ...url, contentType: 'application/octet-stream', maxSizeBytes: OWNER_PROFILE_FILE_LIMIT[kind] };
  }

  /** Checks an upload on its stored bytes (owner's key, size, real type) and stores it again with that type. */
  private async storeChecked(o: Owner, kind: OwnerProfileUploadKind, storageKey: unknown, finalId: string) {
    if (!isOwnerProfileIncomingKeyFor(storageKey, kind, o.id)) throw new ForbiddenException({ code: 'STORAGE_KEY_NOT_OWNED', message: 'Not found.' });
    const size = await this.storage.getObjectSize(storageKey);
    if (size === null) throw new BadRequestException('Uploaded file not found. Complete the upload first.');
    const limit = OWNER_PROFILE_FILE_LIMIT[kind];
    if (size === 0 || size > limit) {
      await this.storage.deleteIfExists(storageKey);
      throw new BadRequestException(`The file must be under ${Math.round(limit / 1024 / 1024)} MB. It was removed.`);
    }
    const bytes = await this.storage.download(storageKey);
    const mime = sniffOwnerProfileFile(kind, bytes.subarray(0, 16));
    if (!mime) {
      await this.storage.deleteIfExists(storageKey);
      throw new BadRequestException(kind === 'cv' ? 'The CV must be a PDF file. It was removed.' : 'The picture must be a JPEG, PNG or WebP image. It was removed.');
    }
    const finalKey = ownerProfileFinalKey(kind, finalId);
    // Stored again with its verified type, so the public link serves it as exactly that type.
    await this.storage.upload(finalKey, bytes, mime);
    await this.storage.deleteIfExists(storageKey);
    return { finalKey, size, mime };
  }

  async confirmUpload(o: Owner, kind: OwnerProfileFileKind, storageKey: unknown, ip?: string): Promise<OwnerProfileAdminView> {
    const { finalKey, size, mime } = await this.storeChecked(o, kind, storageKey, randomUUID());

    const previous = await this.ownerTx(async (sql) => {
      const [cur] = await sql`SELECT photo_key, cv_key, published_photo_key, published_cv_key FROM owner_profile WHERE id = 1`;
      if (kind === 'photo') {
        await sql`INSERT INTO owner_profile (id, draft, photo_key, updated_by) VALUES (1, ${sql.json(emptyOwnerProfile() as never)}, ${finalKey}, ${o.id})
          ON CONFLICT (id) DO UPDATE SET photo_key = EXCLUDED.photo_key, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      } else {
        await sql`INSERT INTO owner_profile (id, draft, cv_key, cv_size_bytes, updated_by) VALUES (1, ${sql.json(emptyOwnerProfile() as never)}, ${finalKey}, ${size}, ${o.id})
          ON CONFLICT (id) DO UPDATE SET cv_key = EXCLUDED.cv_key, cv_size_bytes = EXCLUDED.cv_size_bytes, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      }
      return cur as { photoKey: string | null; cvKey: string | null; publishedPhotoKey: string | null; publishedCvKey: string | null } | undefined;
    });
    // The replaced draft file goes, unless the public page still shows it (it goes on the next publish).
    const old = kind === 'photo' ? previous?.photoKey : previous?.cvKey;
    const live = kind === 'photo' ? previous?.publishedPhotoKey : previous?.publishedCvKey;
    if (old && old !== live) await this.storage.deleteIfExists(old).catch(() => undefined);
    await this.audit(o, kind === 'cv' ? 'owner_profile.cv_uploaded' : 'owner_profile.photo_uploaded', { sizeBytes: size, type: mime }, ip);
    return this.get(o);
  }

  /**
   * A site picture (a project image or the second portrait). It is kept by a random id that the owner then puts in
   * the draft; it shows publicly only once a published snapshot refers to it (for a project, an authorised one).
   */
  async confirmImage(o: Owner, storageKey: unknown, ip?: string): Promise<{ imageId: string }> {
    await this.ownerTx((sql) => sql`SELECT 1 FROM owner_profile LIMIT 1`);
    const imageId = randomUUID();
    const { size, mime } = await this.storeChecked(o, 'image', storageKey, imageId);
    await this.audit(o, 'owner_profile.image_uploaded', { imageId, sizeBytes: size, type: mime }, ip);
    return { imageId };
  }

  /** Owner-only short-lived links to every site picture the draft refers to, for the preview. */
  async draftImageUrls(): Promise<Record<string, string>> {
    const r = await this.row();
    const out: Record<string, string> = {};
    for (const id of ownerProfileImageIds(r?.draft)) out[id] = await this.storage.getReadUrl(ownerProfileFinalKey('image', id), 300);
    return out;
  }

  /** Deletes a site picture the public page does not show. One still published goes on the next publish instead. */
  async removeImage(o: Owner, imageId: string, ip?: string): Promise<{ removed: boolean }> {
    if (!isOwnerImageId(imageId)) throw new NotFoundException('Not found.');
    const r = await this.row();
    if (r?.published && ownerProfileImageIds(r.published).includes(imageId)) return { removed: false };
    await this.storage.deleteIfExists(ownerProfileFinalKey('image', imageId)).catch(() => undefined);
    await this.audit(o, 'owner_profile.image_removed', { imageId }, ip);
    return { removed: true };
  }

  async removeFile(o: Owner, kind: OwnerProfileFileKind, ip?: string): Promise<OwnerProfileAdminView> {
    const prev = await this.ownerTx(async (sql) => {
      const [cur] = await sql`SELECT photo_key, cv_key, published_photo_key, published_cv_key FROM owner_profile WHERE id = 1`;
      if (kind === 'photo') await sql`UPDATE owner_profile SET photo_key = NULL, updated_by = ${o.id}, updated_at = now() WHERE id = 1`;
      else await sql`UPDATE owner_profile SET cv_key = NULL, cv_size_bytes = NULL, updated_by = ${o.id}, updated_at = now() WHERE id = 1`;
      return cur as { photoKey: string | null; cvKey: string | null; publishedPhotoKey: string | null; publishedCvKey: string | null } | undefined;
    });
    const old = kind === 'photo' ? prev?.photoKey : prev?.cvKey;
    const live = kind === 'photo' ? prev?.publishedPhotoKey : prev?.publishedCvKey;
    if (old && old !== live) await this.storage.deleteIfExists(old).catch(() => undefined);
    await this.audit(o, kind === 'cv' ? 'owner_profile.cv_removed' : 'owner_profile.photo_removed', undefined, ip);
    return this.get(o);
  }

  /** Copies the draft and its files into the published snapshot: the only thing the public route can return. */
  async publish(o: Owner, ip?: string): Promise<OwnerProfileAdminView> {
    const stale = await this.ownerTx(async (sql) => {
      const [cur] = await sql`SELECT * FROM owner_profile WHERE id = 1`;
      if (!cur) throw new BadRequestException('Save the profile before publishing it.');
      const r = cur as Row;
      const snapshot = normaliseOwnerProfile(r.draft);
      await sql`UPDATE owner_profile SET published = ${sql.json(snapshot as never)}, published_photo_key = photo_key,
        published_cv_key = cv_key, published_at = now(), updated_by = ${o.id}, updated_at = now() WHERE id = 1`;
      // Site pictures the old snapshot showed that the new one no longer refers to.
      const keep = new Set(ownerProfileImageIds(snapshot));
      const dropped = r.published ? ownerProfileImageIds(r.published).filter((id) => !keep.has(id)).map((id) => ownerProfileFinalKey('image', id)) : [];
      return [r.publishedPhotoKey !== r.photoKey ? r.publishedPhotoKey : null, r.publishedCvKey !== r.cvKey ? r.publishedCvKey : null, ...dropped];
    });
    for (const k of stale) if (k) await this.storage.deleteIfExists(k).catch(() => undefined);
    await this.audit(o, 'owner_profile.published', undefined, ip);
    return this.get(o);
  }

  async unpublish(o: Owner, ip?: string): Promise<OwnerProfileAdminView> {
    await this.ownerTx((sql) => sql`UPDATE owner_profile SET published = NULL, published_at = NULL, updated_by = ${o.id}, updated_at = now() WHERE id = 1`);
    await this.audit(o, 'owner_profile.unpublished', undefined, ip);
    return this.get(o);
  }

  /** The owner's preview of the public page from the current draft. Never public. */
  async preview(): Promise<OwnerProfilePublicView> {
    const r = await this.row();
    return toPublicOwnerProfile(r?.draft ?? emptyOwnerProfile(), { hasPhoto: !!r?.photoKey, hasCv: !!r?.cvKey, publishedAt: null });
  }

  /** Owner-only short-lived links to the draft files, for the editor and preview. */
  async draftFileUrl(kind: OwnerProfileFileKind): Promise<string> {
    const r = await this.row();
    const key = kind === 'photo' ? r?.photoKey : r?.cvKey;
    if (!key) throw new NotFoundException('Not found.');
    return kind === 'cv' ? this.storage.getDownloadUrl(key, normaliseOwnerProfile(r!.draft).cvFilename) : this.storage.getReadUrl(key, 300);
  }

  async auditTrail() {
    try {
      return await this.db.withPlatformOwner((sql) => sql`
        SELECT action, user_email, metadata, created_at FROM owner_profile_audit ORDER BY created_at DESC LIMIT 100`);
    } catch (err) {
      if (isMissingTable(err)) return [];
      throw err;
    }
  }

  // ── public ──

  private async publishedRow(): Promise<Pick<Row, 'published' | 'publishedPhotoKey' | 'publishedCvKey' | 'publishedAt'> | null> {
    if (!this.publicRouteOn) return null;
    try {
      const rows = await this.db.withSystemBypass((sql) => sql`
        SELECT published, published_photo_key, published_cv_key, published_at FROM owner_profile WHERE id = 1 AND published IS NOT NULL`);
      return (rows[0] as Row | undefined) ?? null;
    } catch (err) {
      // Includes "relation does not exist" while migration 141 is held: the page simply does not exist yet.
      this.logger.warn(`Public owner profile unavailable: ${errorMessage(err)}`);
      return null;
    }
  }

  async publicProfile(): Promise<OwnerProfilePublicView> {
    const r = await this.publishedRow();
    if (!r) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return toPublicOwnerProfile(r.published, { hasPhoto: !!r.publishedPhotoKey, hasCv: !!r.publishedCvKey, publishedAt: iso(r.publishedAt) });
  }

  async publicFileUrl(kind: OwnerProfileFileKind): Promise<string> {
    const r = await this.publishedRow();
    const key = kind === 'photo' ? r?.publishedPhotoKey : r?.publishedCvKey;
    if (!r || !key) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return kind === 'cv' ? this.storage.getDownloadUrl(key, normaliseOwnerProfile(r.published).cvFilename) : this.storage.getReadUrl(key, 300);
  }

  /** A site picture of the published page: only one the published snapshot shows (authorised projects only). */
  async publicImageUrl(imageId: string): Promise<string> {
    return this.storage.getReadUrl(await this.publicImageKey(imageId), 300);
  }

  /**
   * The bytes of a published site picture, for the public route. Served by the API (not a changing signed link) so
   * browsers can keep it: an image id names one upload, and a replaced picture gets a new id, so the bytes behind an
   * id never change.
   */
  async publicImageBytes(imageId: string): Promise<{ body: Buffer; contentType: string }> {
    const body = await this.storage.download(await this.publicImageKey(imageId));
    return { body, contentType: sniffImageType(body) };
  }

  /** The bytes of the published profile photo, for the public route (see publicImageBytes). */
  async publicPhotoBytes(): Promise<{ body: Buffer; contentType: string }> {
    const r = await this.publishedRow();
    if (!r?.publishedPhotoKey) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    const body = await this.storage.download(r.publishedPhotoKey);
    return { body, contentType: sniffImageType(body) };
  }

  private async publicImageKey(imageId: string): Promise<string> {
    const r = await this.publishedRow();
    if (!r || !isOwnerImageId(imageId) || !ownerProfileImageIds(r.published, true).includes(imageId)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    }
    return ownerProfileFinalKey('image', imageId);
  }

  private async audit(o: Owner, action: string, metadata?: Record<string, unknown>, ip?: string) {
    await this.ownerTx((sql) => sql`
      INSERT INTO owner_profile_audit (user_id, user_email, action, metadata, ip_address)
      VALUES (${o.id}, ${o.email}, ${action}, ${metadata ? sql.json(metadata as never) : null}, ${ip && /^[0-9a-f:.]+$/i.test(ip) ? ip : null})`);
  }
}

export type { OwnerProfileContent };

/** Content type from the stored bytes' signature (uploads are checked to be one of these on confirm). */
export function sniffImageType(b: Buffer): string {
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  return 'application/octet-stream';
}
