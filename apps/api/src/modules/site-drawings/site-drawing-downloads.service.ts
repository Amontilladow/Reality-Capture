import type { CompanyRole } from '@engineeringos/types';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import JSZip from 'jszip';
import type { SiteDrawingWorkflowStatus, DocumentCategory, M4ReleaseStatus } from '@engineeringos/types';
import {
  siteDrawingOverlay, supersededWatermarkLine, downloadsApprovedOnlyByRole, drawingDownloadBlockReason, documentDownloadBlockReason, edarStamp,
  edarViewNeedsPendingCopy, isEdarGoverned, isEdarReleased, fileExtensionOf, canDownloadDrawingPdfByRole,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { errorMessage } from '../../common/exceptions/error-message';
import { StorageService } from '../storage/storage.service';
import { SIGNED_URL_TTL_SECONDS } from '../storage/signed-url-ttl';
import { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import { buildSupersededViewingCopy } from './drawing-watermark';
import { buildStampedDownloadCopy, stampDateLabel } from './drawing-stamp';
import { buildMergedPackagePdf, type MergedPackagePart } from './packages/package-merged-pdf';
import { resolveLogicalGroup } from './logical-register';
import { buildEdarStampedCopy } from './edar/edar-stamp';
import { loadActiveRelease } from './edar/edar-queries';
import { revisionUploadDate, type SiteDrawingRevisionRow, type SiteDrawingRow } from './site-drawing-rows';
import { getAuthorizedFileFromSource } from './site-drawing-source-file';

// A linked source (e.g. SharePoint) that stalls must not hold the request open
// indefinitely; the caller's catch turns the abort into a 503.
const SOURCE_FETCH_TIMEOUT_MS = 60_000;

const BULK_DOWNLOAD_MAX_DRAWINGS = 25;
const BULK_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
// One merged package PDF is built in memory, so it has its own, firmer limits.
const MERGED_PDF_MAX_DRAWINGS = 150;
const MERGED_PDF_MAX_BYTES = 150 * 1024 * 1024;

// Who is asking for a drawing file. A user request always carries the caller's company role, and every role check
// below runs against it. The server's own internal fetch (a share link reading the source file of a drawing it already
// authorised) says so explicitly with INTERNAL_SYSTEM_ACCESS. A missing role is never read as "internal": it is
// refused (fail closed), so a user-facing call site that forgets the role cannot skip the EDAR / approved-copy checks.
export const INTERNAL_SYSTEM_ACCESS: unique symbol = Symbol('site-drawing-internal-system-access');
export type DrawingFileCaller = CompanyRole | typeof INTERNAL_SYSTEM_ACCESS;

// The caller's role, or null for the explicit internal system caller. Throws for anything else.
export function drawingCallerRole(caller: DrawingFileCaller | null | undefined): CompanyRole | null {
  if (caller === INTERNAL_SYSTEM_ACCESS) return null;
  if (typeof caller === 'string' && caller.length > 0) return caller;
  throw new ForbiddenException('Your role could not be confirmed, so this file is not handed out. Sign in again and retry.');
}

// File delivery for the drawing register: the authorised view/download URL (superseded watermark, status stamp,
// EDAR controlled copy), the bulk ZIP and the merged package PDF. Moved out of SiteDrawingsService unchanged.
@Injectable()
export class SiteDrawingDownloadsService {
  private readonly logger = new Logger(SiteDrawingDownloadsService.name);
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly adapters: SiteDrawingAdapterRegistry,
  ) {}

  // Short-lived, scoped download link for an authenticated, authorized
  // request only (section 9: never a persistent unrestricted signed URL).
  // Authorization is enforced by the controller's own guard + this
  // project-membership assertion; possessing a revisionId alone is never
  // sufficient (it's resolved through the project it actually belongs to).
  //
  // `purpose` splits the one URL this always was into what the spec
  // actually asks for two different things: 'view' backs the
  // in-browser PDF viewer, which must keep working on a superseded
  // revision (section 7/8 require the watermark + history to stay
  // reachable there); 'download' backs an explicit save-the-file action
  // (today: "Download for offline") and is the one the spec means by
  // "no original PDF download through Reality Capture" for a superseded
  // revision -- enforced here, not by hiding the button, and not
  // bypassable by reusing a URL minted before the drawing was superseded
  // (each call re-checks current status; the signed URL itself still
  // expires on its own short TTL regardless).
  //
  // Audited explicitly (writeAccessAudit below) rather than relying on
  // AuditInterceptor; this is a GET route (read, by design: issuing a
  // download URL doesn't change anything), and the interceptor only covers
  // mutating methods. Section 9's "audit events for document access,
  // download" needs this logged regardless of HTTP verb.
  async getAuthorizedDownloadUrl(
    companyId: string, projectId: string, userId: string, revisionId: string, purpose: 'view' | 'download', caller: DrawingFileCaller,
  ): Promise<{ url: string; expiresInSeconds: number; workflowStatus: SiteDrawingWorkflowStatus; isSuperseded: boolean; watermarked: boolean; m4ReleaseStatus?: M4ReleaseStatus | null; edarStamp?: 'released' | 'pending' }> {
    // null only for the explicit internal system caller; a missing role throws here, before anything is read.
    const companyRole = drawingCallerRole(caller);
    await assertProjectInCompany(this.db, companyId, projectId);
    // The document's category comes with the revision (same query), because the stamp wording depends on it.
    const [revision] = await this.db.withTenant(companyId, sql => sql<(SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null })[]>`
      SELECT r.*, d.document_category FROM site_drawing_revisions r
      LEFT JOIN site_drawings d ON d.id = r.drawing_id
      WHERE r.id = ${revisionId} AND r.project_id = ${projectId}
    `);
    if (!revision) throw new NotFoundException(`Revision ${revisionId} not found.`);

    // A revision kept as "current" by a legacy duplicate row, while another row of the same drawing number holds a
    // newer current revision, is superseded for access purposes (view-only, watermarked) like any other history.
    if (!revision.isSuperseded) {
      const group = await this.db.withTenant(companyId, sql => resolveLogicalGroup(sql, projectId, revision.drawingId));
      if (group && group.memberDrawingIds.length > 1 && group.logicalCurrentRevisionId !== revision.id) revision.isSuperseded = true;
    }

    // A Word, Excel or PowerPoint file cannot carry the watermark a superseded PDF gets. For those, the viewer shows a
    // clear SUPERSEDED banner (isSuperseded is returned), and the file itself can be downloaded only by the roles that
    // may download drawings (approved 22 Dec 2026). Every other superseded file keeps the rule below.
    const nonPdf = Boolean(revision.storageKey) && fileExtensionOf(revision.storageKey) !== 'pdf';

    // Engineering Drawing Assurance & Release (Site Drawings, Moe 24 Dec 2026): a download needs an authorised M4
    // Engineering release for the Construction Team and anyone without engineering access; a consultant's Code A/B alone
    // never makes a drawing downloadable. Other categories keep the Construction Team's approved-copies-only rule.
    // Checked here so the single download, the bulk ZIP, the package PDF, offline packages and share links all get the
    // same rule. Only the explicit INTERNAL_SYSTEM_ACCESS caller (a share link's source file) has no role here.
    const governed = isEdarGoverned(revision.documentCategory);
    if (purpose === 'download' && companyRole) {
      const reason = governed
        ? documentDownloadBlockReason(companyRole, revision, revision.documentCategory)
        : downloadsApprovedOnlyByRole(companyRole) ? drawingDownloadBlockReason(companyRole, revision) : null;
      if (reason) throw new ForbiddenException(reason);
    }
    if (revision.isSuperseded && nonPdf) {
      if (purpose === 'download' && (!companyRole || !canDownloadDrawingPdfByRole(companyRole))) {
        throw new ForbiddenException('This file has been superseded. Only a Technical Coordinator, Technical Manager or administrator can download it; anyone can view it in the browser.');
      }
      const url = await this.storage.getReadUrl(revision.storageKey as string, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision);
      await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id, purpose === 'download' ? 'site_drawing.downloaded' : 'site_drawing.viewed_superseded');
      return { url, expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision, workflowStatus: revision.workflowStatus, isSuperseded: true, watermarked: false };
    }

    if (purpose === 'download' && revision.isSuperseded) {
      throw new ForbiddenException('This revision has been superseded and can no longer be downloaded through Reality Capture. View it in the browser, or open the current revision to download.');
    }

    // EDAR: a current Site Drawing is handed out only as a controlled, stamped copy: GREEN (released) or AMBER (pending)
    // on download; AMBER as the viewing copy for anyone who may not download an unreleased drawing (a view URL IS the
    // file). Never the unstamped original to those people.
    if (governed && !revision.isSuperseded && (purpose === 'download' || (companyRole && edarViewNeedsPendingCopy(companyRole, revision)))) {
      const edar = await this.getEdarStampedUrl(companyId, projectId, revision);
      await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id,
        purpose === 'download' ? 'site_drawing.downloaded' : 'site_drawing.viewed_pending_release');
      return { url: edar.url, expiresInSeconds: edar.expiresInSeconds, workflowStatus: revision.workflowStatus, isSuperseded: false,
        watermarked: true, m4ReleaseStatus: revision.m4ReleaseStatus as M4ReleaseStatus | null, edarStamp: edar.kind };
    }

    // A superseded revision is never handed out as its original file: not as a download, not as a "view" URL
    // (a view URL IS the file: whoever receives it can save it). It is served only as a separate, server-generated
    // copy with the SUPERSEDED / NOT FOR CONSTRUCTION watermark written into every page. If that copy cannot be
    // produced the request fails; it never falls back to the unmarked original.
    const { url, expiresInSeconds } = revision.isSuperseded
      ? await this.getSupersededViewingCopyUrl(companyId, projectId, revision)
      : purpose === 'download'
        ? await this.getStampedDownloadUrl(companyId, projectId, revision)
        : revision.storageKey
          ? { url: await this.storage.getReadUrl(revision.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision }
          : await getAuthorizedFileFromSource(this.db, this.adapters, companyId, projectId, revision);

    await this.writeAccessAudit(companyId, projectId, userId, 'site_drawing_revision', revision.id, purpose === 'download' ? 'site_drawing.downloaded' : revision.isSuperseded ? 'site_drawing.viewed_superseded' : 'site_drawing.viewed');
    return { url, expiresInSeconds, workflowStatus: revision.workflowStatus, isSuperseded: revision.isSuperseded, watermarked: revision.isSuperseded, m4ReleaseStatus: (revision.m4ReleaseStatus ?? null) as M4ReleaseStatus | null };
  }

  // The EDAR copy of a current Site Drawing: GREEN with reviewer, release date, revision and reference once M4
  // Engineering released it; AMBER "PENDING REVIEW / NOT RELEASED FOR CONSTRUCTION" otherwise. Generated once per
  // (revision, file content, release) and cached under its own key; the original is only read. Fails closed.
  async getEdarStampedUrl(
    companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null },
  ): Promise<{ url: string; expiresInSeconds: number; kind: 'released' | 'pending' }> {
    const bytes = await this.buildEdarCopy(companyId, projectId, revision);
    return { url: await this.storage.getReadUrl(bytes.key, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision, kind: bytes.kind };
  }

  // Same copy, as bytes (share links stream it). Returns the cache key too.
  async buildEdarCopy(
    companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null },
  ): Promise<{ key: string; kind: 'released' | 'pending'; bytes: Buffer | null }> {
    const release = isEdarReleased({ workflowStatus: revision.workflowStatus, isSuperseded: revision.isSuperseded, m4ReleaseStatus: revision.m4ReleaseStatus as M4ReleaseStatus | null })
      ? await this.db.withTenant(companyId, (sql) => loadActiveRelease(sql, revision.id))
      : null;
    const stamp = edarStamp(release, revision.revisionNumber);
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    const tag = release ? `released-${release.releaseRef.replace(/[^A-Za-z0-9]+/g, '-')}` : 'pending';
    const key = `${companyId}/derived/${projectId}/edar-${revision.id}-${fingerprint}-${tag}.pdf`;
    if ((await this.storage.getObjectSize(key)) !== null) return { key, kind: stamp.kind, bytes: null };
    if (revision.storageKey && fileExtensionOf(revision.storageKey) !== 'pdf') {
      throw new ForbiddenException('This file cannot carry the M4 Engineering stamp, so it is not handed out until it is released as a PDF.');
    }
    let original: Buffer;
    try {
      if (revision.storageKey) {
        original = await this.storage.download(revision.storageKey);
      } else {
        const source = await getAuthorizedFileFromSource(this.db, this.adapters, companyId, projectId, revision);
        const res = await fetch(source.url, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`source responded ${res.status}`);
        original = Buffer.from(await res.arrayBuffer());
      }
    } catch (err) {
      this.logger.warn(`EDAR copy of revision ${revision.id} could not read its file: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The drawing file could not be retrieved. Try again.');
    }
    try {
      const stamped = await buildEdarStampedCopy(original, stamp, stampDateLabel(revisionUploadDate(revision)));
      await this.storage.upload(key, stamped, 'application/pdf');
      return { key, kind: stamp.kind, bytes: stamped };
    } catch (err) {
      this.logger.warn(`EDAR stamped copy for revision ${revision.id} failed: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The stamped copy of this drawing could not be prepared, so it is not handed out. Try again.');
    }
  }

  // The watermarked viewing copy lives under its own key and is generated once per (revision, file content);
  // the original object is only ever read. A revision synced from an external source with no local file is
  // fetched through its adapter's short-lived URL, server-side, and stamped the same way.
  private async getSupersededViewingCopyUrl(companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null }): Promise<{ url: string; expiresInSeconds: number }> {
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    // Drawings keep their existing cache key; other categories carry their own wording, so their copies are kept apart.
    const wording = revision.documentCategory && revision.documentCategory !== 'SITE_DRAWING' ? '-not-for-use' : '';
    const copyKey = `${companyId}/derived/${projectId}/superseded-view-${revision.id}-${fingerprint}${wording}.pdf`;
    if ((await this.storage.getObjectSize(copyKey)) === null) {
      const [drawing] = await this.db.withTenant(companyId, sql => sql<SiteDrawingRow[]>`SELECT * FROM site_drawings WHERE id = ${revision.drawingId} AND project_id = ${projectId}`);
      let original: Buffer;
      try {
        if (revision.storageKey) {
          original = await this.storage.download(revision.storageKey);
        } else {
          const source = await getAuthorizedFileFromSource(this.db, this.adapters, companyId, projectId, revision);
          const res = await fetch(source.url, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
          if (!res.ok) throw new Error(`source responded ${res.status}`);
          original = Buffer.from(await res.arrayBuffer());
        }
        const copy = await buildSupersededViewingCopy(original, {
          drawingNumber: drawing?.drawingNumber ?? '', revisionNumber: revision.revisionNumber, line2: supersededWatermarkLine(revision.documentCategory ?? (drawing?.documentCategory as DocumentCategory | undefined)),
        });
        await this.storage.upload(copyKey, copy, 'application/pdf');
      } catch (err) {
        this.logger.warn(`Superseded viewing copy for revision ${revision.id} failed: ${errorMessage(err)}`);
        throw new ServiceUnavailableException('The watermarked view of this superseded revision could not be prepared, so it is not shown. Try again, or open the current revision.');
      }
    }
    return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingSupersededCopy), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingSupersededCopy };
  }

  // A DOWNLOAD of a current revision is a generated copy carrying the same status stamp the viewer shows, plus the
  // date the revision was uploaded (Moe, 24 Dec 2026: the document's own date, never the download day). The stored
  // original is only read. The copy is cached per (revision, file content, status, upload day).
  // A PDF that cannot be stamped fails the request; it never falls back to the unstamped original. A file that is
  // not a PDF at all cannot carry the stamp and is handed out as it is.
  private async getStampedDownloadUrl(companyId: string, projectId: string, revision: SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null }): Promise<{ url: string; expiresInSeconds: number }> {
    const overlay = siteDrawingOverlay({ workflowStatus: revision.workflowStatus, isSuperseded: false, documentClassification: revision.documentClassification }, revision.documentCategory);
    const uploadedOn = revisionUploadDate(revision);
    const day = uploadedOn.toISOString().slice(0, 10);
    const fingerprint = (revision.contentHash ?? `size${revision.fileSizeBytes ?? 'x'}`).slice(0, 16);
    const statusKey = overlay.label.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    // "-up" marks copies that carry the upload date, so a copy cached under the old download-date stamp is never served.
    const copyKey = `${companyId}/derived/${projectId}/download-${revision.id}-${fingerprint}-${statusKey}-up${day}.pdf`;
    if ((await this.storage.getObjectSize(copyKey)) !== null) {
      return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision };
    }
    let original: Buffer;
    try {
      if (revision.storageKey) {
        original = await this.storage.download(revision.storageKey);
      } else {
        const source = await getAuthorizedFileFromSource(this.db, this.adapters, companyId, projectId, revision);
        const res = await fetch(source.url);
        if (!res.ok) throw new Error(`source responded ${res.status}`);
        original = Buffer.from(await res.arrayBuffer());
      }
    } catch (err) {
      this.logger.warn(`Download of revision ${revision.id} could not read its file: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The drawing file could not be retrieved for download. Try again.');
    }
    if (original.subarray(0, 5).toString('latin1') !== '%PDF-') {
      // Not a PDF: nothing to stamp. Same file the viewer would get.
      return revision.storageKey
        ? { url: await this.storage.getReadUrl(revision.storageKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision }
        : await getAuthorizedFileFromSource(this.db, this.adapters, companyId, projectId, revision);
    }
    try {
      const stamped = await buildStampedDownloadCopy(original, overlay, uploadedOn);
      await this.storage.upload(copyKey, stamped, 'application/pdf');
    } catch (err) {
      this.logger.warn(`Stamped download copy for revision ${revision.id} failed: ${errorMessage(err)}`);
      throw new ServiceUnavailableException('The stamped copy of this drawing could not be prepared, so it is not downloaded. Try again.');
    }
    return { url: await this.storage.getReadUrl(copyKey, SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision), expiresInSeconds: SIGNED_URL_TTL_SECONDS.siteDrawingCurrentRevision };
  }

  // Bulk download from the register: the CURRENT revision of each selected drawing, each exactly as a single
  // "Download PDF" would hand it out (stamped copy, access audited per file), in one ZIP. The caller's role is
  // checked by the controller. Limits keep one request from exhausting memory: at most BULK_DOWNLOAD_MAX_DRAWINGS
  // drawings and BULK_DOWNLOAD_MAX_BYTES in total; anything left out is listed in NOT_INCLUDED.txt, never silently dropped.
  async bulkDownloadCurrent(companyId: string, projectId: string, userId: string, ids: string[], companyRole: CompanyRole): Promise<{ buffer: Buffer; filename: string; included: number; skipped: number }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) throw new BadRequestException('Select at least one drawing.');
    if (unique.length > BULK_DOWNLOAD_MAX_DRAWINGS) throw new BadRequestException(`Select at most ${BULK_DOWNLOAD_MAX_DRAWINGS} drawings per download.`);
    const rows = await this.db.withTenant(companyId, sql => sql<{ id: string; drawingNumber: string; revisionId: string | null; revisionNumber: string | null }[]>`
      SELECT d.id, d.drawing_number, r.id AS revision_id, r.revision_number, r.storage_key
      FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
      WHERE d.project_id = ${projectId} AND d.id = ANY(${unique}::uuid[])
    `);
    const byId = new Map(rows.map(r => [r.id, r]));
    const zip = new JSZip();
    const skipped: string[] = [];
    const usedNames = new Set<string>();
    let total = 0;
    for (const id of unique) {
      const row = byId.get(id);
      if (!row) { skipped.push(`${id}: drawing not found in this project`); continue; }
      const label = `${row.drawingNumber}${row.revisionNumber ? ` Rev ${row.revisionNumber}` : ''}`;
      if (!row.revisionId) { skipped.push(`${label}: no revision on file`); continue; }
      try {
        const { url } = await this.getAuthorizedDownloadUrl(companyId, projectId, userId, row.revisionId, 'download', companyRole);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`storage responded ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (total + bytes.length > BULK_DOWNLOAD_MAX_BYTES) { skipped.push(`${label}: skipped, the download would exceed ${Math.round(BULK_DOWNLOAD_MAX_BYTES / 1024 / 1024)} MB. Download it on its own.`); continue; }
        total += bytes.length;
        const base = `${row.drawingNumber}${row.revisionNumber ? `_Rev-${row.revisionNumber}` : ''}`.replace(/[^A-Za-z0-9._ -]+/g, '_');
        const ext = fileExtensionOf((row as { storageKey?: string | null }).storageKey) || 'pdf';
        let name = `${base}.${ext}`;
        for (let n = 2; usedNames.has(name.toLowerCase()); n += 1) name = `${base} (${n}).${ext}`;
        usedNames.add(name.toLowerCase());
        zip.file(name, bytes);
      } catch (err) {
        skipped.push(`${label}: ${err instanceof ForbiddenException || err instanceof NotFoundException ? (err as Error).message : 'could not be prepared, try again'}`);
      }
    }
    const included = Object.keys(zip.files).length;
    if (skipped.length) zip.file('NOT_INCLUDED.txt', `These selected drawings are not in this ZIP:\r\n\r\n${skipped.join('\r\n')}\r\n`);
    if (included === 0 && skipped.length) throw new BadRequestException(`Nothing could be downloaded: ${skipped.join('; ')}`);
    // PDFs are already compressed: store them as they are.
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
    const stamp = new Date().toISOString().slice(0, 10);
    return { buffer, filename: `drawings_${stamp}.zip`, included, skipped: skipped.length };
  }

  // A whole package as ONE PDF: the current revision of each drawing, as the same stamped copy the single download
  // gives, behind a contents page (Moe, 24 Dec 2026). Each drawing goes through getAuthorizedDownloadUrl(), so the
  // Construction Team still gets approved (Code A/B) stamped PDFs only, and every access is audited. Anything left
  // out (not approved for this role, not a PDF, too large) is named on the contents page, never silently dropped.
  async mergedPdfCurrent(
    companyId: string, projectId: string, userId: string, ids: string[], packageName: string, companyRole: CompanyRole,
  ): Promise<{ buffer: Buffer; filename: string; included: number; excluded: { label: string; reason: string }[] }> {
    await assertProjectInCompany(this.db, companyId, projectId);
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) throw new BadRequestException('This package has no drawings to download.');
    if (unique.length > MERGED_PDF_MAX_DRAWINGS) {
      throw new BadRequestException(`This package has ${unique.length} drawings; one merged PDF can hold at most ${MERGED_PDF_MAX_DRAWINGS}. Download its drawings in smaller selections.`);
    }
    const { rows, projectName } = await this.db.withTenant(companyId, async (sql) => {
      const rows = await sql<{ id: string; drawingNumber: string; drawingTitle: string | null; revisionId: string | null; revisionNumber: string | null; storageKey: string | null }[]>`
        SELECT d.id, d.drawing_number, d.drawing_title, r.id AS revision_id, r.revision_number, r.storage_key
        FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
        WHERE d.project_id = ${projectId} AND d.id = ANY(${unique}::uuid[])
      `;
      const [p] = await sql<{ name: string }[]>`SELECT name FROM projects WHERE id = ${projectId}`;
      return { rows, projectName: p?.name ?? null };
    });
    const byId = new Map(rows.map(r => [r.id, r]));
    const parts: MergedPackagePart[] = [];
    const excluded: { label: string; reason: string }[] = [];
    let total = 0;
    for (const id of unique) {
      const row = byId.get(id);
      if (!row) continue;
      const label = `${row.drawingNumber}${row.revisionNumber ? ` Rev ${row.revisionNumber}` : ''}`;
      if (!row.revisionId) { excluded.push({ label, reason: 'no revision on file' }); continue; }
      if (row.storageKey && fileExtensionOf(row.storageKey) !== 'pdf') { excluded.push({ label, reason: `a ${fileExtensionOf(row.storageKey).toUpperCase() || 'non-PDF'} file, download it on its own` }); continue; }
      try {
        const { url } = await this.getAuthorizedDownloadUrl(companyId, projectId, userId, row.revisionId, 'download', companyRole);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`storage responded ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (total + bytes.length > MERGED_PDF_MAX_BYTES) { excluded.push({ label, reason: `left out, the file would pass ${Math.round(MERGED_PDF_MAX_BYTES / 1024 / 1024)} MB; download it on its own` }); continue; }
        total += bytes.length;
        parts.push({ drawingNumber: row.drawingNumber, revisionNumber: row.revisionNumber, title: row.drawingTitle, bytes });
      } catch (err) {
        excluded.push({ label, reason: err instanceof ForbiddenException || err instanceof NotFoundException || err instanceof BadRequestException ? (err as Error).message : 'could not be prepared, try again' });
      }
    }
    if (parts.length === 0) {
      throw new BadRequestException(`Nothing in this package could be downloaded: ${excluded.map(e => `${e.label}: ${e.reason}`).join('; ')}`);
    }
    const merged = await buildMergedPackagePdf({ packageName, projectName, parts, excluded });
    const base = packageName.replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'drawing-package';
    return { buffer: merged.buffer, filename: `${base}_${new Date().toISOString().slice(0, 10)}.pdf`, included: merged.included, excluded: merged.excluded };
  }

  // Supplements, does not replace, AuditInterceptor's generic coverage of
  // mutating routes; mirrors RfisService.writeRfiAudit()'s own pattern
  // for the same reason (a GET-based access the interceptor can't see).
  private async writeAccessAudit(companyId: string, projectId: string, userId: string, resourceType: string, resourceId: string, action: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, source)
      VALUES (${companyId}, ${projectId}, ${userId}, ${action}, ${resourceType}, ${resourceId}, 'api')
    `);
  }
}
