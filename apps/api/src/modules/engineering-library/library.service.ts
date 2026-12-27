import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { AuthenticatedUser, PaginationMeta } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import {
  DEFAULT_LIBRARY_CATEGORIES, DEFAULT_LIBRARY_MAX_FILE_BYTES, LIBRARY_ALLOWED_EXTENSIONS,
  LIBRARY_DOWNLOAD_URL_TTL_SECONDS, fileExtension, finalKey, incomingKey, isIncomingKeyFor, safeMime,
} from './library.constants';
import type {
  AddLibraryVersionDto, CreateLibraryCategoryDto, LibraryUploadUrlDto, ListLibraryQueryDto,
  RegisterLibraryDocumentDto, UpdateLibraryDocumentDto,
} from './dto/library.dto';
import { pageWindow } from '../../database/page-window';

type LibraryUser = Pick<AuthenticatedUser, 'id' | 'email' | 'companyId' | 'companyRole' | 'firstName' | 'lastName'>;

// Row shapes of the queries below (migration 108; postgres.js camelCases the columns, timestamps arrive as Date).
export interface LibraryCategoryRow { id: string; slug: string; name: string; sortOrder: number; isSystem: boolean }
/** library_documents, as SELECT * returns it. */
export interface LibraryDocumentRow {
  id: string; companyId: string; categoryId: string | null; title: string; description: string | null; tags: string[];
  originalFilename: string; mimeType: string; sizeBytes: number; storageKey: string; currentVersion: number; uploadedBy: string | null;
  createdAt: Date; updatedAt: Date; deletedAt: Date | null; deletedBy: string | null; searchVector: string;
}
/** A list() row: the document without its storage key, plus the category and uploader names. */
export type LibraryListRow = Pick<LibraryDocumentRow,
  'id' | 'title' | 'description' | 'tags' | 'categoryId' | 'originalFilename' | 'mimeType' | 'sizeBytes' | 'currentVersion' | 'createdAt' | 'updatedAt' | 'deletedAt'>
  & { categoryName: string | null; uploadedByName: string | null; fullCount: number };
export interface LibraryVersionRow { versionNo: number; originalFilename: string; mimeType: string; sizeBytes: number; createdAt: Date }
export interface LibraryHistoryRow { action: string; userName: string | null; changes: unknown; metadata: unknown; occurredAt: Date }
type StorageKeyRow = { storageKey: string };

@Injectable()
export class LibraryService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly access: ProjectAccessService,
  ) {}

  get maxFileBytes(): number {
    const n = Number(this.config.get<string>('LIBRARY_MAX_FILE_BYTES'));
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_LIBRARY_MAX_FILE_BYTES;
  }

  // ── Authorization ─────────────────────────────────────────────────────────
  // "Authorized Project Team member": an all-projects management role, or a member of at least one project of
  // THIS company who is not an external subcontractor. Company-scoped by RLS as well, so another company's
  // users can never see these rows even by id. Delete/erase/new-version are separately owner-only (controller
  // guard), never granted by role.
  async assertTeamMember(u: LibraryUser): Promise<void> {
    if (this.access.hasAllProjectsAccess(u.companyRole)) return;
    const ok = await this.db.withTenant(u.companyId, async (sql) => {
      const [row] = await sql<{ member: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM project_members WHERE user_id = ${u.id} AND role <> 'subcontractor'
        ) AS member`;
      return Boolean(row?.member);
    });
    if (!ok) {
      throw new ForbiddenException({ code: 'LIBRARY_TEAM_ONLY', message: 'The Engineering Library is available to project team members.' });
    }
  }

  // ── Categories ────────────────────────────────────────────────────────────
  /**
   * Lists the company's categories. Writes only for a company with no categories yet: it seeds the default
   * set first, in one statement (no production data is written by migration). Every later call only reads.
   */
  async listCategories(u: LibraryUser): Promise<(LibraryCategoryRow & { documentCount: number })[]> {
    await this.assertTeamMember(u);
    return this.db.withTenant(u.companyId, async (sql) => {
      const [existing] = await sql<{ seeded: boolean }[]>`SELECT EXISTS (SELECT 1 FROM library_categories WHERE company_id = ${u.companyId}) AS seeded`;
      if (!existing?.seeded) {
        await sql`
          INSERT INTO library_categories (company_id, slug, name, sort_order, is_system)
          SELECT ${u.companyId}::uuid, d.slug, d.name, (d.ord - 1)::int, true
          FROM unnest(${DEFAULT_LIBRARY_CATEGORIES.map((c) => c.slug)}::text[], ${DEFAULT_LIBRARY_CATEGORIES.map((c) => c.name)}::text[])
            WITH ORDINALITY AS d(slug, name, ord)
          ON CONFLICT (company_id, slug) DO NOTHING`;
      }
      return sql<(LibraryCategoryRow & { documentCount: number })[]>`
        SELECT c.id, c.slug, c.name, c.sort_order, c.is_system,
               (SELECT COUNT(*) FROM library_documents d WHERE d.category_id = c.id AND d.deleted_at IS NULL)::int AS document_count
        FROM library_categories c WHERE c.company_id = ${u.companyId} ORDER BY c.sort_order, c.name`;
    });
  }

  async createCategory(u: LibraryUser, dto: CreateLibraryCategoryDto): Promise<LibraryCategoryRow> {
    const slug = dto.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    if (!slug) throw new BadRequestException('Category name must contain letters or digits.');
    const [row] = await this.db.withTenant(u.companyId, async (sql) => {
      const [max] = await sql<{ next: number }[]>`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM library_categories WHERE company_id = ${u.companyId}`;
      return sql<LibraryCategoryRow[]>`
        INSERT INTO library_categories (company_id, slug, name, sort_order, is_system, created_by)
        VALUES (${u.companyId}, ${slug}, ${dto.name.trim()}, ${Number(max.next)}, false, ${u.id})
        ON CONFLICT (company_id, slug) DO NOTHING
        RETURNING id, slug, name, sort_order, is_system`;
    });
    if (!row) throw new BadRequestException('A category with this name already exists.');
    await this.audit(u, 'library.category_created', 'library_category', row.id, dto.name.trim());
    return row;
  }

  // ── Upload ────────────────────────────────────────────────────────────────
  private assertUploadable(filename: string): string {
    const ext = fileExtension(filename);
    if (!ext || !LIBRARY_ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        `File type ".${ext || '?'}" is not accepted in the Engineering Library. Allowed: ${[...LIBRARY_ALLOWED_EXTENSIONS].join(', ')}.`,
      );
    }
    return ext;
  }

  async getUploadUrl(u: LibraryUser, dto: LibraryUploadUrlDto): Promise<{ uploadUrl: string; storageKey: string; contentType: string; maxSizeBytes: number }> {
    await this.assertTeamMember(u);
    const ext = this.assertUploadable(dto.filename);
    if (dto.declaredSizeBytes && dto.declaredSizeBytes > this.maxFileBytes) {
      throw new BadRequestException(`File exceeds the ${Math.round(this.maxFileBytes / 1048576)} MB Library limit.`);
    }
    const key = incomingKey(u.companyId, u.id, randomUUID(), ext);
    const mime = safeMime(dto.contentType);
    const url = await this.storage.getUploadUrl(key, mime, this.maxFileBytes);
    // The client must PUT with exactly this Content-Type header.
    return { ...url, contentType: mime, maxSizeBytes: this.maxFileBytes };
  }

  /**
   * Validates an uploaded incoming object and promotes it to a final key the browser holds no URL for.
   * Always removes the incoming object afterwards; removes the promoted copy again if the caller's DB step fails.
   */
  private async promote(u: LibraryUser, incoming: string, originalFilename: string): Promise<{ key: string; size: number }> {
    if (!isIncomingKeyFor(incoming, u.companyId, u.id)) {
      throw new ForbiddenException({ code: 'STORAGE_KEY_NOT_OWNED', message: 'The referenced upload does not belong to you.' });
    }
    const ext = this.assertUploadable(originalFilename);
    const incomingExt = incoming.split('.').pop();
    if (incomingExt !== ext) throw new BadRequestException('File extension does not match the upload.');
    const size = await this.storage.getObjectSize(incoming);
    if (size === null) throw new BadRequestException('Uploaded file not found. Complete the upload before registering it.');
    if (size > this.maxFileBytes) {
      await this.storage.deleteIfExists(incoming);
      throw new BadRequestException(`Uploaded file exceeds the ${Math.round(this.maxFileBytes / 1048576)} MB Library limit and was removed.`);
    }
    const key = finalKey(u.companyId, randomUUID(), ext);
    await this.storage.copy(incoming, key);
    await this.storage.deleteIfExists(incoming);
    return { key, size };
  }

  async register(u: LibraryUser, dto: RegisterLibraryDocumentDto): Promise<Pick<LibraryDocumentRow, 'id' | 'title' | 'originalFilename' | 'mimeType' | 'sizeBytes' | 'currentVersion' | 'createdAt'>> {
    await this.assertTeamMember(u);
    const { key, size } = await this.promote(u, dto.storageKey, dto.originalFilename);
    const mime = safeMime(dto.contentType);
    try {
      const doc = await this.db.withTenant(u.companyId, async (sql) => {
        if (dto.categoryId) {
          const [c] = await sql<{ ok: number }[]>`SELECT 1 AS ok FROM library_categories WHERE id = ${dto.categoryId} AND company_id = ${u.companyId}`;
          if (!c) throw new BadRequestException('Unknown category.');
        }
        const [d] = await sql<Pick<LibraryDocumentRow, 'id' | 'title' | 'originalFilename' | 'mimeType' | 'sizeBytes' | 'currentVersion' | 'createdAt'>[]>`
          INSERT INTO library_documents (company_id, category_id, title, description, tags, original_filename, mime_type, size_bytes, storage_key, uploaded_by)
          VALUES (${u.companyId}, ${dto.categoryId ?? null}, ${dto.title.trim()}, ${dto.description ?? null}, ${normaliseTags(dto.tags)},
                  ${dto.originalFilename}, ${mime}, ${size}, ${key}, ${u.id})
          RETURNING id, title, original_filename, mime_type, size_bytes, current_version, created_at`;
        await sql`
          INSERT INTO library_document_versions (company_id, document_id, version_no, storage_key, original_filename, mime_type, size_bytes, uploaded_by)
          VALUES (${u.companyId}, ${d.id}, 1, ${key}, ${dto.originalFilename}, ${mime}, ${size}, ${u.id})`;
        return d;
      });
      await this.audit(u, 'library.uploaded', 'library_document', doc.id, dto.title.trim(), { sizeBytes: size, filename: dto.originalFilename });
      return doc;
    } catch (err) {
      await this.storage.deleteIfExists(key); // our own just-created copy, referenced by no row
      throw err;
    }
  }

  // Owner-only (controller guard): adds a new version; earlier versions and their objects are never touched.
  async addVersion(u: LibraryUser, documentId: string, dto: AddLibraryVersionDto): Promise<{ documentId: string; version: number }> {
    const existing = await this.requireDocument(u, documentId, true);
    const { key, size } = await this.promote(u, dto.storageKey, dto.originalFilename);
    const mime = safeMime(dto.contentType);
    try {
      const next = Number(existing.currentVersion) + 1;
      await this.db.withTenant(u.companyId, async (sql) => {
        await sql`
          INSERT INTO library_document_versions (company_id, document_id, version_no, storage_key, original_filename, mime_type, size_bytes, uploaded_by)
          VALUES (${u.companyId}, ${documentId}, ${next}, ${key}, ${dto.originalFilename}, ${mime}, ${size}, ${u.id})`;
        await sql`
          UPDATE library_documents SET storage_key = ${key}, original_filename = ${dto.originalFilename}, mime_type = ${mime},
                 size_bytes = ${size}, current_version = ${next}, updated_at = now()
          WHERE id = ${documentId} AND company_id = ${u.companyId}`;
      });
      await this.audit(u, 'library.version_added', 'library_document', documentId, existing.title, { version: next, sizeBytes: size });
      return { documentId, version: next };
    } catch (err) {
      await this.storage.deleteIfExists(key);
      throw err;
    }
  }

  // ── Read ──────────────────────────────────────────────────────────────────
  async list(u: LibraryUser, q: ListLibraryQueryDto, isOwner: boolean): Promise<PaginationMeta & { data: LibraryListRow[] }> {
    await this.assertTeamMember(u);
    const { page, perPage, offset } = pageWindow(q, { defaultPerPage: 25 });
    const includeDeleted = isOwner && q.includeDeleted === 'true';
    const rows = await this.db.withTenant(u.companyId, (sql) => sql<LibraryListRow[]>`
      SELECT d.id, d.title, d.description, d.tags, d.category_id, c.name AS category_name, d.original_filename, d.mime_type,
             d.size_bytes, d.current_version, d.created_at, d.updated_at, d.deleted_at,
             (usr.first_name || ' ' || usr.last_name) AS uploaded_by_name,
             COUNT(*) OVER() AS full_count
      FROM library_documents d
      LEFT JOIN library_categories c ON c.id = d.category_id
      LEFT JOIN users usr ON usr.id = d.uploaded_by
      WHERE d.company_id = ${u.companyId}
        AND (${includeDeleted} OR d.deleted_at IS NULL)
        AND (${q.categoryId ?? null}::uuid IS NULL OR d.category_id = ${q.categoryId ?? null})
        AND (${q.tag ?? null}::text IS NULL OR ${q.tag?.toLowerCase() ?? null} = ANY(d.tags))
        AND (${q.search ?? null}::text IS NULL OR d.search_vector @@ plainto_tsquery('english', ${q.search ?? null})
             OR d.title ILIKE ${'%' + (q.search ?? '').replace(/[%_\\]/g, '\\$&') + '%'})
      ORDER BY d.created_at DESC
      LIMIT ${perPage} OFFSET ${offset}`);
    return this.db.paginate(rows, page, perPage);
  }

  private async requireDocument(u: LibraryUser, id: string, includeDeleted = false): Promise<LibraryDocumentRow> {
    const [doc] = await this.db.withTenant(u.companyId, (sql) => sql<LibraryDocumentRow[]>`
      SELECT * FROM library_documents
      WHERE id = ${id} AND company_id = ${u.companyId} AND (${includeDeleted} OR deleted_at IS NULL)`);
    if (!doc) throw new NotFoundException('Document not found.');
    return doc;
  }

  async get(u: LibraryUser, id: string): Promise<Omit<LibraryDocumentRow, 'storageKey'> & { versions: LibraryVersionRow[] }> {
    await this.assertTeamMember(u);
    const doc = await this.requireDocument(u, id);
    const versions = await this.db.withTenant(u.companyId, (sql) => sql<LibraryVersionRow[]>`
      SELECT version_no, original_filename, mime_type, size_bytes, created_at FROM library_document_versions
      WHERE document_id = ${id} AND company_id = ${u.companyId} ORDER BY version_no DESC`);
    const { storageKey: _omit, ...safe } = doc;
    return { ...safe, versions };
  }

  async downloadUrl(u: LibraryUser, id: string, version?: number): Promise<{ url: string; expiresInSeconds: number; filename: string }> {
    await this.assertTeamMember(u);
    const doc = await this.requireDocument(u, id);
    let key = doc.storageKey;
    let filename = doc.originalFilename;
    if (version && version !== Number(doc.currentVersion)) {
      const [v] = await this.db.withTenant(u.companyId, (sql) => sql<{ storageKey: string; originalFilename: string }[]>`
        SELECT storage_key, original_filename FROM library_document_versions
        WHERE document_id = ${id} AND company_id = ${u.companyId} AND version_no = ${version}`);
      if (!v) throw new NotFoundException('Version not found.');
      key = v.storageKey; filename = v.originalFilename;
    }
    const url = await this.storage.getDownloadUrl(key, filename, LIBRARY_DOWNLOAD_URL_TTL_SECONDS);
    await this.audit(u, 'library.downloaded', 'library_document', id, doc.title, { version: version ?? Number(doc.currentVersion) });
    return { url, expiresInSeconds: LIBRARY_DOWNLOAD_URL_TTL_SECONDS, filename };
  }

  // ── Metadata (never file content) ─────────────────────────────────────────
  async updateMetadata(u: LibraryUser, id: string, dto: UpdateLibraryDocumentDto): Promise<Pick<LibraryDocumentRow, 'id' | 'title' | 'description' | 'tags' | 'categoryId' | 'updatedAt'>> {
    await this.assertTeamMember(u);
    const before = await this.requireDocument(u, id);
    const [row] = await this.db.withTenant(u.companyId, async (sql) => {
      if (dto.categoryId) {
        const [c] = await sql<{ ok: number }[]>`SELECT 1 AS ok FROM library_categories WHERE id = ${dto.categoryId} AND company_id = ${u.companyId}`;
        if (!c) throw new BadRequestException('Unknown category.');
      }
      // Only these four columns can change. storage_key, size, filename, uploader, version are not assignable.
      return sql<Pick<LibraryDocumentRow, 'id' | 'title' | 'description' | 'tags' | 'categoryId' | 'updatedAt'>[]>`
        UPDATE library_documents SET
          title = COALESCE(${dto.title?.trim() ?? null}, title),
          description = COALESCE(${dto.description ?? null}, description),
          category_id = COALESCE(${dto.categoryId ?? null}, category_id),
          tags = COALESCE(${dto.tags ? normaliseTags(dto.tags) : null}::text[], tags),
          updated_at = now()
        WHERE id = ${id} AND company_id = ${u.companyId} AND deleted_at IS NULL
        RETURNING id, title, description, tags, category_id, updated_at`;
    });
    await this.audit(u, dto.title && dto.title.trim() !== before.title ? 'library.renamed' : 'library.metadata_updated',
      'library_document', id, dto.title ?? before.title,
      { changes: { title: dto.title ? { from: before.title, to: dto.title.trim() } : undefined, categoryId: dto.categoryId, tags: dto.tags } });
    return row;
  }

  // ── Owner-only destructive actions (controller guard enforces the owner) ──
  async softDelete(u: LibraryUser, id: string): Promise<{ id: string; deleted: boolean }> {
    const doc = await this.requireDocument(u, id);
    await this.db.withTenant(u.companyId, (sql) => sql`
      UPDATE library_documents SET deleted_at = now(), deleted_by = ${u.id}, updated_at = now()
      WHERE id = ${id} AND company_id = ${u.companyId}`);
    await this.audit(u, 'library.deleted', 'library_document', id, doc.title);
    return { id, deleted: true };
  }

  async restore(u: LibraryUser, id: string): Promise<{ id: string; restored: boolean }> {
    const doc = await this.requireDocument(u, id, true);
    await this.db.withTenant(u.companyId, (sql) => sql`
      UPDATE library_documents SET deleted_at = NULL, deleted_by = NULL, updated_at = now()
      WHERE id = ${id} AND company_id = ${u.companyId}`);
    await this.audit(u, 'library.restored', 'library_document', id, doc.title);
    return { id, restored: true };
  }

  /** Permanent erase: only a document already in the deleted state, removes every version's object, then the rows. */
  async erase(u: LibraryUser, id: string): Promise<{ id: string; erased: boolean }> {
    const doc = await this.requireDocument(u, id, true);
    if (!doc.deletedAt) throw new BadRequestException('Delete the document first; only deleted documents can be permanently erased.');
    const versions = await this.db.withTenant(u.companyId, (sql) => sql<StorageKeyRow[]>`
      SELECT storage_key FROM library_document_versions WHERE document_id = ${id} AND company_id = ${u.companyId}`);
    const keys = new Set<string>([doc.storageKey, ...versions.map((v) => v.storageKey)]);
    for (const k of keys) await this.storage.delete(k);
    await this.db.withTenant(u.companyId, (sql) => sql`DELETE FROM library_documents WHERE id = ${id} AND company_id = ${u.companyId}`);
    await this.audit(u, 'library.erased', 'library_document', id, doc.title, { objectsRemoved: keys.size });
    return { id, erased: true };
  }

  // ── Usage and audit ───────────────────────────────────────────────────────
  async usage(u: LibraryUser): Promise<{ documents: number; deletedDocuments: number; bytesUsed: number; maxFileBytes: number }> {
    await this.assertTeamMember(u);
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql<{ documents: number; bytesUsed: number; deletedDocuments: number }[]>`
      SELECT (SELECT COUNT(*) FROM library_documents WHERE company_id = ${u.companyId} AND deleted_at IS NULL)::int AS documents,
             (SELECT COALESCE(SUM(size_bytes), 0) FROM library_document_versions WHERE company_id = ${u.companyId})::bigint AS bytes_used,
             (SELECT COUNT(*) FROM library_documents WHERE company_id = ${u.companyId} AND deleted_at IS NOT NULL)::int AS deleted_documents`);
    return { documents: Number(row.documents), deletedDocuments: Number(row.deletedDocuments), bytesUsed: Number(row.bytesUsed), maxFileBytes: this.maxFileBytes };
  }

  async history(u: LibraryUser, id: string): Promise<LibraryHistoryRow[]> {
    await this.assertTeamMember(u);
    await this.requireDocument(u, id, true);
    return this.db.withTenant(u.companyId, (sql) => sql<LibraryHistoryRow[]>`
      SELECT action, user_name, changes, metadata, occurred_at FROM audit_log
      WHERE company_id = ${u.companyId} AND resource_type = 'library_document' AND resource_id = ${id}
      ORDER BY occurred_at DESC LIMIT 200`);
  }

  private async audit(u: LibraryUser, action: string, resourceType: string, resourceId: string, label: string, metadata?: Record<string, unknown>) {
    await this.db.withTenant(u.companyId, (sql) => sql`
      INSERT INTO audit_log (company_id, project_id, user_id, user_email, user_name, action, resource_type, resource_id, resource_label, metadata, source)
      VALUES (${u.companyId}, NULL, ${u.id}, ${u.email}, ${`${u.firstName} ${u.lastName}`.trim()}, ${action}, ${resourceType},
              ${resourceId}, ${label.slice(0, 500)}, ${metadata ? JSON.stringify(metadata) : null}, 'api')`);
  }
}

function normaliseTags(tags?: string[]): string[] {
  return [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}
