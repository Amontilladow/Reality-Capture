import type { CompanyRole, SiteDrawingOfflinePackage, SiteDrawingOfflinePackageStatus, SiteDrawingRevision, DocumentCategory } from '@engineeringos/types';
import { documentDownloadBlockReason, isEdarGoverned } from '@engineeringos/types';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { isConfirmedCurrent } from './site-drawing-workflow';
import { toSiteDrawingRevision, type SiteDrawingRevisionRow } from './site-drawing-rows';
import type { CompleteOfflinePackageDto } from './dto/offline-package.dto';

// Offline packages of the drawing register. Moved out of SiteDrawingsService unchanged.
@Injectable()
export class SiteDrawingOfflinePackagesService {
  constructor(private readonly db: DatabaseService) {}

  // ── Offline packages (brief section 8; metadata only; the PDF bytes
  // live in the client's own IndexedDB, never in Postgres) ───────────────

  async startOfflinePackage(companyId: string, userId: string, projectId: string, revisionId: string, companyRole: CompanyRole): Promise<SiteDrawingOfflinePackage> {
    // Only users start offline packages; a missing role fails closed instead of skipping the EDAR check below.
    if (!companyRole) throw new ForbiddenException('Your role could not be confirmed, so this file is not handed out. Sign in again and retry.');
    await assertProjectInCompany(this.db, companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const [revision] = await sql<(SiteDrawingRevisionRow & { documentCategory?: DocumentCategory | null })[]>`
        SELECT r.*, d.document_category FROM site_drawing_revisions r LEFT JOIN site_drawings d ON d.id = r.drawing_id
        WHERE r.id = ${revisionId} AND r.project_id = ${projectId}`;
      if (!revision) throw new NotFoundException(`Revision ${revisionId} not found.`);
      if (revision.isSuperseded) throw new ForbiddenException('A superseded revision cannot be downloaded for offline use. Open the current revision instead.');
      // An offline copy is a download: the same EDAR / approved-copies rule as the Download button.
      if (isEdarGoverned(revision.documentCategory)) {
        const reason = documentDownloadBlockReason(companyRole, revision, revision.documentCategory);
        if (reason) throw new ForbiddenException(reason);
      }
      if (!revision.offlineEligibility) throw new BadRequestException('This revision is not eligible for offline download.');

      const [pkg] = await sql<SiteDrawingOfflinePackageRow[]>`
        INSERT INTO site_drawing_offline_packages (company_id, user_id, project_id, drawing_id, revision_id, status)
        VALUES (${companyId}, ${userId}, ${projectId}, ${revision.drawingId}, ${revisionId}, 'DOWNLOADING')
        ON CONFLICT (user_id, revision_id) DO UPDATE SET status = 'DOWNLOADING', updated_at = now()
        RETURNING *
      `;
      return toOfflinePackage(pkg);
    });
  }

  // The client reports what actually happened to the download; a
  // 'FAILED' report here is exactly how section 8/10's "a partial or
  // corrupted download is never presented as a complete package" is
  // enforced: the server trusts the client's own integrity check, not a
  // bare "it finished" signal.
  async completeOfflinePackage(companyId: string, userId: string, packageId: string, dto: CompleteOfflinePackageDto): Promise<SiteDrawingOfflinePackage> {
    const [pkg] = await this.db.withTenant(companyId, sql => sql<SiteDrawingOfflinePackageRow[]>`
      UPDATE site_drawing_offline_packages
      SET status = ${dto.status}, content_hash = ${dto.contentHash ?? null}, file_size_bytes = ${dto.fileSizeBytes ?? null},
          downloaded_at = CASE WHEN ${dto.status} = 'COMPLETE' THEN now() ELSE downloaded_at END,
          last_verified_at = now(), updated_at = now()
      WHERE id = ${packageId} AND user_id = ${userId} RETURNING *
    `);
    if (!pkg) throw new NotFoundException(`Offline package ${packageId} not found.`);
    return toOfflinePackage(pkg);
  }

  async listOfflinePackages(companyId: string, userId: string, projectId?: string): Promise<SiteDrawingOfflinePackage[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<SiteDrawingOfflinePackageRow[]>`
      SELECT * FROM site_drawing_offline_packages
      WHERE user_id = ${userId} AND status != 'REMOVED' AND (${projectId ?? null}::uuid IS NULL OR project_id = ${projectId ?? null})
      ORDER BY updated_at DESC
    `);
    return rows.map(toOfflinePackage);
  }

  // Revalidates one offline package against the current register on
  // reconnect (section 8: "revalidate metadata and detect changed,
  // superseded, withdrawn, or revoked documents"). Returns the package's
  // own freshness alongside the revision it was taken from, so the client
  // can show "this offline copy has been superseded" without a second
  // round trip.
  async revalidateOfflinePackage(companyId: string, userId: string, packageId: string): Promise<{ package: SiteDrawingOfflinePackage; revision: SiteDrawingRevision; isStale: boolean }> {
    return this.db.withTenant(companyId, async (sql) => {
      const [pkg] = await sql<SiteDrawingOfflinePackageRow[]>`SELECT * FROM site_drawing_offline_packages WHERE id = ${packageId} AND user_id = ${userId}`;
      if (!pkg) throw new NotFoundException(`Offline package ${packageId} not found.`);
      const [revision] = await sql<SiteDrawingRevisionRow[]>`SELECT * FROM site_drawing_revisions WHERE id = ${pkg.revisionId}`;
      if (!revision) throw new NotFoundException(`Revision for offline package ${packageId} no longer exists.`);

      const isStale = revision.isSuperseded || revision.workflowStatus === 'WITHDRAWN' || !isConfirmedCurrent(revision.workflowStatus, revision.isSuperseded, revision.documentClassification);
      const newStatus: SiteDrawingOfflinePackageStatus = isStale ? 'STALE' : pkg.status;
      const [updated] = await sql<SiteDrawingOfflinePackageRow[]>`
        UPDATE site_drawing_offline_packages SET status = ${newStatus}, last_verified_at = now(), updated_at = now()
        WHERE id = ${packageId} RETURNING *
      `;
      return { package: toOfflinePackage(updated), revision: toSiteDrawingRevision(revision), isStale };
    });
  }

  async removeOfflinePackage(companyId: string, userId: string, packageId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_offline_packages SET status = 'REMOVED', updated_at = now() WHERE id = ${packageId} AND user_id = ${userId}
    `);
  }

  // Clears every offline-package record for a user in this company (section
  // 9: "Clear locally cached protected data when the user signs out or
  // access policy requires it"). Only clears the server-side *record* of
  // what's cached; the client is responsible for actually deleting the
  // IndexedDB bytes on sign-out; see the web app's offline store for that
  // half.
  async clearAllOfflinePackagesForUser(companyId: string, userId: string): Promise<number> {
    const rows = await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_offline_packages SET status = 'REMOVED', updated_at = now()
      WHERE user_id = ${userId} AND status != 'REMOVED' RETURNING id
    `);
    return rows.length;
  }
}

interface SiteDrawingOfflinePackageRow {
  id: string; companyId: string; userId: string; projectId: string; drawingId: string; revisionId: string;
  status: SiteDrawingOfflinePackageStatus; contentHash: string | null; fileSizeBytes: string | number | null;
  downloadedAt: string | null; lastVerifiedAt: string; createdAt: string; updatedAt: string;
}

function toOfflinePackage(row: SiteDrawingOfflinePackageRow): SiteDrawingOfflinePackage {
  return {
    id: row.id, companyId: row.companyId, userId: row.userId, projectId: row.projectId, drawingId: row.drawingId,
    revisionId: row.revisionId, status: row.status, contentHash: row.contentHash ?? undefined,
    fileSizeBytes: row.fileSizeBytes != null ? Number(row.fileSizeBytes) : undefined, downloadedAt: row.downloadedAt ?? undefined,
    lastVerifiedAt: row.lastVerifiedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
