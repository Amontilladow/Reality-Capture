import { BadRequestException, ForbiddenException, GoneException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DOCUMENT_CATEGORY_RULES, downloadsApprovedOnlyByRole, isApprovedForDownload, documentDownloadBlockReason, isEdarGoverned, isEdarReleased, M4_RELEASE_STATUS_LABELS, type Actor, type DocumentCategory, type M4ReleaseStatus } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { StorageService } from '../storage/storage.service';
import { SiteDrawingsService } from '../site-drawings/site-drawings.service';
import { SiteDrawingDownloadsService } from '../site-drawings/site-drawing-downloads.service';
import { revisionUploadDate } from '../site-drawings/site-drawing-rows';
import { buildStatusStampedCopy, stampForRevision } from './drawing-status-stamp';
import { generateToken, hashToken, isTokenShape } from './qr-link-token';
import type { CreateQrLinkDto, QrAccessMode, QrEntityType } from './dto/qr-links.dto';

// A linked source (e.g. SharePoint) that stalls must not hold the request open
// indefinitely; the caller's catch turns the abort into a 503.
const SOURCE_FETCH_TIMEOUT_MS = 60_000;


interface LinkRow {
  id: string; companyId: string; entityType: QrEntityType; entityId: string; projectId: string | null; revisionId: string | null;
  accessMode: QrAccessMode; label: string | null; expiresAt: Date | null; revokedAt: Date | null; createdBy: string | null;
}

export interface QrLinkInfo {
  kind: QrEntityType;
  accessMode: QrAccessMode;
  expiresAt: string | null;
  title: string;
  fileName: string;
  // Drawings and the other Projects Documents Hub categories (all site_drawing entities)
  documentCategory?: DocumentCategory;
  categoryLabel?: string;
  contractorName?: string | null;
  drawingNumber?: string;
  revision?: string;
  scannedRevision?: string | null;
  outOfDate?: boolean;
  statusLabel?: string;
  issueDate?: string | null;
  // Site Drawings (EDAR): the M4 Engineering release status and whether this link serves a released copy.
  m4ReleaseStatus?: M4ReleaseStatus | null;
  m4ReleaseLabel?: string | null;
  releasedForConstruction?: boolean;
  // Library documents
  version?: number;
}

export interface QrLinkFile {
  kind: 'bytes' | 'redirect';
  fileName: string;
  contentType?: string;
  bytes?: Buffer;
  url?: string;
}

const STATUS_LABELS: Record<string, string> = {
  APPROVED: 'Code A: Approved', APPROVED_FOR_CONSTRUCTION: 'Code A: Approved', APPROVED_WITH_COMMENTS: 'Code B: Approved with comments',
  REVISE_RESUBMIT: 'Code C: Revise and resubmit', UNDER_REVIEW: 'Code UR: Under review', UNKNOWN: 'Code UR: Under review',
  REJECTED: 'Code D: Rejected', WITHDRAWN: 'Code D: Rejected', SUPERSEDED: 'Superseded',
};

// Share links: a revocable, optionally expiring link to one drawing or one Engineering Library document. The
// link is the whole credential; the file itself is only ever streamed (drawings, with the current status stamp)
// or handed over as a short-lived signed URL (library documents). Storage is never exposed directly, the Private
// Vault cannot be linked, and a superseded drawing revision is never handed out: the link always serves the
// current revision.
@Injectable()
export class QrLinksService {
  private readonly logger = new Logger(QrLinksService.name);
  constructor(
    private readonly db: DatabaseService,
    private readonly access: ProjectAccessService,
    private readonly storage: StorageService,
    private readonly drawings: SiteDrawingsService,
    private readonly downloads: SiteDrawingDownloadsService,
  ) {}

  // ── Creating and managing (signed-in) ─────────────────────────────────────
  async create(u: Actor, dto: CreateQrLinkDto) {
    if (dto.accessMode === 'public') {
      if (!this.access.hasAllProjectsAccess(u.companyRole)) {
        throw new ForbiddenException('Only managers can create a link that anyone can open. Choose "M4OS users only", or ask a manager.');
      }
      if (!dto.expiresInDays) throw new BadRequestException('A link that anyone can open must have an expiry date.');
    }

    let projectId: string | null = null;
    let revisionId: string | null = null;
    let label = dto.label?.trim() || null;
    if (dto.entityType === 'site_drawing') {
      if (!dto.projectId) throw new BadRequestException('projectId is required for a drawing.');
      if (!(await this.access.canAccessProject(u, dto.projectId))) throw new ForbiddenException('You do not have access to this project.');
      const drawing = await this.drawings.getDrawing(u.companyId, dto.projectId, dto.entityId);
      // The Construction Team downloads approved copies only (Moe, 24 Dec 2026), so it cannot share a link to one
      // that isn't approved either.
      // Site Drawings (EDAR): whoever may not download an unreleased drawing cannot share one either.
      if (isEdarGoverned(drawing.documentCategory)) {
        const reason = drawing.currentRevision ? documentDownloadBlockReason(u.companyRole, drawing.currentRevision, drawing.documentCategory) : 'This drawing has no revision to share.';
        if (reason) throw new ForbiddenException(reason.replace('download it', 'share or download it'));
      } else if (downloadsApprovedOnlyByRole(u.companyRole) && !(drawing.currentRevision && isApprovedForDownload(drawing.currentRevision))) {
        throw new ForbiddenException('Only approved copies (Code A or B) can be shared or downloaded.');
      }
      projectId = dto.projectId;
      revisionId = drawing.currentRevision?.id ?? null;
      label = label ?? drawing.drawingNumber;
    } else {
      await this.assertLibraryMember(u);
      const [doc] = await this.db.withTenant(u.companyId, (sql) => sql`
        SELECT title FROM library_documents WHERE id = ${dto.entityId} AND company_id = ${u.companyId} AND deleted_at IS NULL`);
      if (!doc) throw new NotFoundException('Document not found.');
      label = label ?? (doc.title as string);
    }

    const token = generateToken();
    const expiresAt = dto.expiresInDays ? new Date(Date.now() + dto.expiresInDays * 86_400_000) : null;
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql`
      INSERT INTO qr_share_links (company_id, entity_type, entity_id, project_id, revision_id, token_hash, access_mode, label, expires_at, created_by)
      VALUES (${u.companyId}, ${dto.entityType}, ${dto.entityId}, ${projectId}, ${revisionId}, ${hashToken(token)}, ${dto.accessMode}, ${label}, ${expiresAt}, ${u.id})
      RETURNING id, created_at`);
    await this.audit(u.companyId, projectId, u.id, 'qr_link.created', row.id as string, { entityType: dto.entityType, entityId: dto.entityId, accessMode: dto.accessMode, expiresAt });
    // The raw token is returned exactly once; only its hash is stored.
    return { id: row.id as string, token, path: `/q/${token}`, accessMode: dto.accessMode, expiresAt: expiresAt?.toISOString() ?? null, label };
  }

  async list(u: Actor, entityType: QrEntityType, entityId: string) {
    const rows = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT l.project_id, l.id, l.access_mode, l.label, l.expires_at, l.revoked_at, l.created_at, l.view_count, l.download_count, l.last_accessed_at,
             l.created_by, (u.first_name || ' ' || u.last_name) AS created_by_name
      FROM qr_share_links l LEFT JOIN users u ON u.id = l.created_by
      WHERE l.company_id = ${u.companyId} AND l.entity_type = ${entityType} AND l.entity_id = ${entityId}
      ORDER BY l.created_at DESC LIMIT 50`);
    // A drawing's links are visible only to people who can open its project (create() applies the same rule).
    if (entityType === 'site_drawing') {
      const projectIds = [...new Set(rows.map((r) => r.projectId as string | null).filter((v): v is string => Boolean(v)))];
      for (const pid of projectIds) {
        if (!(await this.access.canAccessProject(u, pid))) return [];
      }
    }
    const mine = (r: { createdBy: string | null }) => r.createdBy === u.id || this.access.hasAllProjectsAccess(u.companyRole);
    return rows.map((r) => ({
      id: r.id as string, accessMode: r.accessMode as QrAccessMode, label: r.label as string | null,
      expiresAt: r.expiresAt as Date | null, revokedAt: r.revokedAt as Date | null, createdAt: r.createdAt as Date,
      viewCount: Number(r.viewCount), downloadCount: Number(r.downloadCount), lastAccessedAt: r.lastAccessedAt as Date | null,
      createdByName: (r.createdByName as string | null) ?? null, canRevoke: mine(r as { createdBy: string | null }),
      state: r.revokedAt ? 'revoked' : r.expiresAt && new Date(r.expiresAt as Date) <= new Date() ? 'expired' : 'active',
    }));
  }

  async revoke(u: Actor, id: string) {
    const [link] = await this.db.withTenant(u.companyId, (sql) => sql<LinkRow[]>`SELECT * FROM qr_share_links WHERE id = ${id} AND company_id = ${u.companyId}`);
    if (!link) throw new NotFoundException('Link not found.');
    if (link.createdBy !== u.id && !this.access.hasAllProjectsAccess(u.companyRole)) throw new ForbiddenException('Only the person who made this link, or a manager, can revoke it.');
    await this.db.withTenant(u.companyId, (sql) => sql`
      UPDATE qr_share_links SET revoked_at = COALESCE(revoked_at, now()), revoked_by = ${u.id} WHERE id = ${id} AND company_id = ${u.companyId}`);
    await this.audit(u.companyId, link.projectId, u.id, 'qr_link.revoked', id, {});
    return { id, revoked: true };
  }

  // ── Opening a link ────────────────────────────────────────────────────────
  // viewer === null: an anonymous visitor, who may open "public" links only.
  // viewer set: a signed-in user, who may open links of their own company (either mode).
  async open(token: string, viewer: Actor | null): Promise<{ requiresLogin: true } | { requiresLogin: false; info: QrLinkInfo }> {
    const link = await this.loadLink(token, viewer);
    if (!link) return { requiresLogin: true };
    const info = await this.describe(link);
    await this.touch(link, 'view');
    return { requiresLogin: false, info };
  }

  async file(token: string, viewer: Actor | null): Promise<QrLinkFile> {
    const link = await this.loadLink(token, viewer);
    if (!link) throw new ForbiddenException('Sign in to M4OS to open this link.');
    const file = link.entityType === 'site_drawing' ? await this.drawingFile(link, viewer) : await this.libraryFile(link);
    await this.touch(link, 'download');
    await this.audit(link.companyId, link.projectId, viewer?.id ?? null, 'qr_link.downloaded', link.id, { entityType: link.entityType, entityId: link.entityId, anonymous: !viewer });
    return file;
  }

  // Returns null only for "this needs a signed-in user" (so the caller can say so without revealing anything else).
  private async loadLink(token: string, viewer: Actor | null): Promise<LinkRow | null> {
    if (!isTokenShape(token)) throw new NotFoundException('This link does not exist.');
    const [link] = await this.db.withSystemBypass((sql) => sql<LinkRow[]>`SELECT * FROM qr_share_links WHERE token_hash = ${hashToken(token)}`);
    if (!link) throw new NotFoundException('This link does not exist.');
    if (viewer && viewer.companyId !== link.companyId) throw new NotFoundException('This link does not exist.');
    if (link.revokedAt) throw new GoneException('This link has been turned off by its owner.');
    if (link.expiresAt && new Date(link.expiresAt) <= new Date()) throw new GoneException('This link has expired.');
    if (!viewer && link.accessMode !== 'public') return null;
    return link;
  }

  private async describe(link: LinkRow): Promise<QrLinkInfo> {
    const base = { kind: link.entityType, accessMode: link.accessMode, expiresAt: link.expiresAt ? new Date(link.expiresAt).toISOString() : null };
    if (link.entityType === 'site_drawing') {
      const { drawing, rev } = await this.currentRevisionOf(link);
      return {
        ...base, title: drawing.drawingTitle, fileName: this.drawingFileName(drawing.drawingNumber, rev.revisionNumber),
        documentCategory: drawing.documentCategory ?? 'SITE_DRAWING',
        categoryLabel: DOCUMENT_CATEGORY_RULES[drawing.documentCategory ?? 'SITE_DRAWING']?.label ?? 'Site Drawings',
        contractorName: drawing.contractorName ?? null,
        drawingNumber: drawing.drawingNumber, revision: rev.revisionNumber, scannedRevision: await this.pinnedRevisionLabel(link),
        outOfDate: Boolean(link.revisionId && link.revisionId !== rev.id), statusLabel: STATUS_LABELS[rev.workflowStatus] ?? 'Code UR: Under review',
        issueDate: rev.issueDate ?? null,
        ...(isEdarGoverned(drawing.documentCategory) ? {
          m4ReleaseStatus: rev.m4ReleaseStatus ?? null,
          m4ReleaseLabel: rev.m4ReleaseStatus ? M4_RELEASE_STATUS_LABELS[rev.m4ReleaseStatus] : null,
          releasedForConstruction: isEdarReleased(rev),
        } : {}),
      };
    }
    const doc = await this.libraryDoc(link);
    return { ...base, title: doc.title, fileName: doc.originalFilename, version: doc.currentVersion };
  }

  private async currentRevisionOf(link: LinkRow) {
    if (!link.projectId) throw new NotFoundException('This item is no longer available.');
    // Only "not found" means the drawing is gone; any other failure (a database error) must surface as an error.
    const drawing = await this.drawings.getDrawing(link.companyId, link.projectId, link.entityId).catch((err: unknown) => {
      if (err instanceof NotFoundException) return null;
      throw err;
    });
    const rev = drawing?.currentRevision;
    if (!drawing || !rev) throw new NotFoundException('This item is no longer available.');
    return { drawing, rev };
  }

  private async pinnedRevisionLabel(link: LinkRow): Promise<string | null> {
    if (!link.revisionId) return null;
    const [r] = await this.db.withTenant(link.companyId, (sql) => sql`SELECT revision_number FROM site_drawing_revisions WHERE id = ${link.revisionId}`);
    return (r?.revisionNumber as string | undefined) ?? null;
  }

  private drawingFileName(number: string, revision: string): string {
    return `${number}_Rev${revision}`.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() + '.pdf';
  }

  private async drawingFile(link: LinkRow, viewer: Actor | null = null): Promise<QrLinkFile> {
    const { drawing, rev } = await this.currentRevisionOf(link);
    // Site Drawings (EDAR): a link, an old QR code or a printed QR always serves the controlled copy of the CURRENT
    // revision: GREEN when M4 Engineering released it, otherwise the AMBER "PENDING REVIEW / NOT RELEASED FOR
    // CONSTRUCTION" viewing copy. It is never the consultant-stamped or unstamped original, so no link generated before
    // EDAR can bypass the release gate. The copy is the one the Documents Hub viewer shows.
    if (isEdarGoverned(drawing.documentCategory)) {
      if (rev.storageKey && !/\.pdf$/i.test(rev.storageKey)) {
        throw new BadRequestException('Links and QR codes are available for PDF documents only. Download this file from the Projects Documents Hub instead.');
      }
      try {
        const copy = await this.downloads.buildEdarCopy(link.companyId, link.projectId as string, { ...(rev as object), drawingId: drawing.id, documentCategory: drawing.documentCategory } as never);
        const bytes = copy.bytes ?? await this.storage.download(copy.key);
        return { kind: 'bytes', fileName: this.drawingFileName(drawing.drawingNumber, rev.revisionNumber), contentType: 'application/pdf', bytes };
      } catch (err) {
        if (err instanceof ForbiddenException || err instanceof BadRequestException) throw err;
        this.logger.warn(`EDAR copy for link ${link.id} failed: ${err instanceof Error ? err.message : err}`);
        throw new ServiceUnavailableException('The stamped copy of this drawing could not be prepared. Try again in a moment.');
      }
    }
    // Other documents: a signed-in Construction Team member gets a file through a link only when its current revision
    // is approved, the same rule as the Documents Hub's own Download button (Moe, 24 Dec 2026).
    if (viewer && downloadsApprovedOnlyByRole(viewer.companyRole) && !isApprovedForDownload({ workflowStatus: rev.workflowStatus, isSuperseded: false })) {
      throw new ForbiddenException('Only approved copies (Code A or B) can be downloaded. You can still view this drawing in M4OS.');
    }
    // A link hands out a status-stamped PDF. A Word, Excel or PowerPoint document cannot carry the stamp, so it is not
    // shared this way (and never as an unstamped original); say so instead of a misleading "try again".
    if (rev.storageKey && !/\.pdf$/i.test(rev.storageKey)) {
      throw new BadRequestException('Links and QR codes are available for PDF documents only. Download this file from the Projects Documents Hub instead.');
    }
    // Only the current revision is ever served (a superseded one is never downloadable). Internal files are read
    // straight from storage; a file that lives at an external source is fetched through the drawing service.
    let original: Buffer;
    try {
      if (rev.storageKey) {
        original = await this.storage.download(rev.storageKey);
      } else {
        if (!link.createdBy) throw new Error('no owner to authorise the source fetch');
        const source = await this.downloads.getAuthorizedDownloadUrl(link.companyId, link.projectId as string, link.createdBy, rev.id, 'download');
        const res = await fetch(source.url, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`source responded ${res.status}`);
        original = Buffer.from(await res.arrayBuffer());
      }
      const stamped = await buildStatusStampedCopy(original, stampForRevision({ workflowStatus: rev.workflowStatus, isSuperseded: false, documentClassification: rev.documentClassification }, drawing.documentCategory, revisionUploadDate(rev)));
      return { kind: 'bytes', fileName: this.drawingFileName(drawing.drawingNumber, rev.revisionNumber), contentType: 'application/pdf', bytes: stamped };
    } catch (err) {
      this.logger.warn(`Stamped copy for link ${link.id} failed: ${err instanceof Error ? err.message : err}`);
      // Fail closed: never hand out the unstamped original through a link.
      throw new ServiceUnavailableException(`The stamped copy of this ${drawing.documentCategory && drawing.documentCategory !== 'SITE_DRAWING' ? 'document' : 'drawing'} could not be prepared. Try again in a moment.`);
    }
  }

  private async libraryDoc(link: LinkRow) {
    const [doc] = await this.db.withTenant(link.companyId, (sql) => sql`
      SELECT title, original_filename, storage_key, current_version FROM library_documents
      WHERE id = ${link.entityId} AND company_id = ${link.companyId} AND deleted_at IS NULL`);
    if (!doc) throw new NotFoundException('This item is no longer available.');
    return { title: doc.title as string, originalFilename: doc.originalFilename as string, storageKey: doc.storageKey as string, currentVersion: Number(doc.currentVersion) };
  }

  private async libraryFile(link: LinkRow): Promise<QrLinkFile> {
    const doc = await this.libraryDoc(link);
    const url = await this.storage.getDownloadUrl(doc.storageKey, doc.originalFilename, 120);
    return { kind: 'redirect', fileName: doc.originalFilename, url };
  }

  private async assertLibraryMember(u: Actor): Promise<void> {
    if (this.access.hasAllProjectsAccess(u.companyRole)) return;
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT EXISTS (SELECT 1 FROM project_members WHERE user_id = ${u.id} AND role <> 'subcontractor') AS member`);
    if (!row?.member) throw new ForbiddenException('The Engineering Library is available to project team members.');
  }

  private async touch(link: LinkRow, kind: 'view' | 'download'): Promise<void> {
    await this.db.withTenant(link.companyId, (sql) => kind === 'view'
      ? sql`UPDATE qr_share_links SET view_count = view_count + 1, last_accessed_at = now() WHERE id = ${link.id}`
      : sql`UPDATE qr_share_links SET download_count = download_count + 1, last_accessed_at = now() WHERE id = ${link.id}`);
  }

  private async audit(companyId: string, projectId: string | null, userId: string | null, action: string, resourceId: string, metadata: Record<string, unknown>): Promise<void> {
    await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, metadata, source)
      VALUES (${companyId}, ${projectId}, ${userId}, ${action}, 'qr_link', ${resourceId}, ${sql.json(metadata)}, 'api')`);
  }
}
