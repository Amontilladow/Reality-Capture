import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';
import { resolveIncomingRevision } from '../drawing-identity';
import type { DocumentCategory, ContractorPartyType, SiteDrawingWorkflowStatus } from '@engineeringos/types';
import type { ResolveRevisionConflictDto } from '../dto/resolve-revision-conflict.dto';

export interface RevisionConflictItem {
  id: string; projectId: string; drawingId: string; drawingNumber: string; drawingTitle: string;
  revisionNumber: string; status: 'OPEN' | 'KEPT_EXISTING' | 'ACCEPTED_AS_REVISION'; reason: string; createdAt: string;
  existing: { revisionId: string; sourceProvider: string | null; contentHash: string | null; fileSizeBytes: number | null; uploadedAt: string };
  incoming: { sourceProvider: string | null; sourceFileId: string | null; contentHash: string | null; fileSizeBytes: number | null; uploadedBy: string | null; importBatchId: string | null; hasStoredFile: boolean };
  resolvedBy: string | null; resolvedAt: string | null; resolutionNote: string | null; resolvedRevisionId: string | null;
}

interface ConflictRow {
  id: string; projectId: string; drawingId: string; existingRevisionId: string; revisionNumber: string;
  incomingStorageKey: string | null; incomingContentHash: string | null; incomingFileSize: string | number | null;
  incomingSourceProvider: string | null; incomingSourceFileId: string | null; incomingSourceRevisionId: string | null; incomingSourceWebUrl: string | null;
  incomingWorkflowStatus: SiteDrawingWorkflowStatus | null; incomingUploadedBy: string | null; incomingImportBatchId: string | null;
  incomingMetadata: { drawingTitle?: string | null; discipline?: string | null; issueDate?: string | null; sourceStatusRaw?: string | null } | null;
  reason: string; status: ConflictStatus; resolvedBy: string | null; resolvedAt: string | null; resolutionNote: string | null; resolvedRevisionId: string | null; createdAt: string;
}
type ConflictStatus = 'OPEN' | 'KEPT_EXISTING' | 'ACCEPTED_AS_REVISION';

// The review queue for "same drawing number + same revision + different content".
// Both files are preserved by the resolver; this service lists the open conflicts and
// records the authorised, audited decision. Storage keys are never returned.
@Injectable()
export class RevisionConflictsService {
  constructor(private readonly db: DatabaseService) {}

  async list(companyId: string, projectId: string, status?: ConflictStatus): Promise<RevisionConflictItem[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<(ConflictRow & {
      drawingNumber: string; drawingTitle: string; exSourceProvider: string | null; exHash: string | null; exSize: string | number | null; exCreatedAt: string;
    })[]>`
      SELECT c.*, d.drawing_number, d.drawing_title, r.source_provider AS ex_source_provider, r.content_hash AS ex_hash,
             r.file_size_bytes AS ex_size, r.created_at AS ex_created_at
      FROM site_drawing_revision_conflicts c
      JOIN site_drawings d ON d.id = c.drawing_id
      JOIN site_drawing_revisions r ON r.id = c.existing_revision_id
      WHERE c.project_id = ${projectId} AND (${status ?? null}::text IS NULL OR c.status = ${status ?? null})
      ORDER BY c.created_at DESC
    `);
    return rows.map((c) => ({
      id: c.id, projectId: c.projectId, drawingId: c.drawingId, drawingNumber: c.drawingNumber, drawingTitle: c.drawingTitle,
      revisionNumber: c.revisionNumber, status: c.status, reason: c.reason, createdAt: c.createdAt,
      existing: { revisionId: c.existingRevisionId, sourceProvider: c.exSourceProvider, contentHash: c.exHash, fileSizeBytes: c.exSize === null ? null : Number(c.exSize), uploadedAt: c.exCreatedAt },
      incoming: {
        sourceProvider: c.incomingSourceProvider, sourceFileId: c.incomingSourceFileId, contentHash: c.incomingContentHash,
        fileSizeBytes: c.incomingFileSize === null ? null : Number(c.incomingFileSize), uploadedBy: c.incomingUploadedBy,
        importBatchId: c.incomingImportBatchId, hasStoredFile: !!c.incomingStorageKey,
      },
      resolvedBy: c.resolvedBy, resolvedAt: c.resolvedAt, resolutionNote: c.resolutionNote, resolvedRevisionId: c.resolvedRevisionId,
    }));
  }

  async resolve(companyId: string, projectId: string, conflictId: string, userId: string, dto: ResolveRevisionConflictDto): Promise<RevisionConflictItem> {
    await this.db.withTenant(companyId, async (sql) => {
      const [c] = await sql<ConflictRow[]>`
        SELECT * FROM site_drawing_revision_conflicts WHERE id = ${conflictId} AND project_id = ${projectId} FOR UPDATE
      `;
      if (!c) throw new NotFoundException(`Revision conflict ${conflictId} not found.`);
      if (c.status !== 'OPEN') throw new ConflictException(`This conflict was already resolved (${c.status}).`);

      let resolvedRevisionId: string | null = null;
      let status: ConflictStatus = 'KEPT_EXISTING';
      if (dto.action === 'ACCEPT_AS_REVISION') {
        const label = dto.revisionNumber?.trim();
        if (!label) throw new BadRequestException('Provide the revision number this file should be stored as. The system does not invent one.');
        const [drawing] = await sql<{
          drawingNumber: string; drawingTitle: string; discipline: string | null;
          documentCategory: DocumentCategory | null; contractorId: string | null; submissionType: ContractorPartyType | null;
        }[]>`
          SELECT drawing_number, drawing_title, discipline, document_category, contractor_id, submission_type FROM site_drawings WHERE id = ${c.drawingId}`;
        const [used] = await sql`SELECT 1 FROM site_drawing_revisions WHERE drawing_id = ${c.drawingId} AND lower(revision_number) = lower(${label})`;
        if (used) throw new ConflictException(`Revision "${label}" already exists on this drawing. Choose a revision number that is not already used.`);
        const res = await resolveIncomingRevision(sql, {
          companyId, projectId, origin: 'manual', drawingNumber: drawing.drawingNumber, drawingTitle: drawing.drawingTitle, discipline: drawing.discipline,
          // The file is accepted onto THIS document: its category and contractor are its identity (migration 131).
          documentCategory: drawing.documentCategory ?? 'SITE_DRAWING', contractorId: drawing.contractorId ?? null, submissionType: drawing.submissionType ?? null,
          revisionNumber: label, workflowStatus: c.incomingWorkflowStatus ?? 'UNDER_REVIEW',
          issueDate: c.incomingMetadata?.issueDate ?? null, sourceStatusRaw: c.incomingMetadata?.sourceStatusRaw ?? null,
          fileSizeBytes: c.incomingFileSize === null ? null : Number(c.incomingFileSize), contentHash: null, storageKey: c.incomingStorageKey,
          sourceProvider: 'internal', uploadedBy: userId, extractionStatus: 'MANUAL',
          reviewNote: `Accepted from conflict ${c.id} (was claiming revision "${c.revisionNumber}"). Original provenance: ${c.incomingSourceProvider ?? 'unknown'} file ${c.incomingSourceFileId ?? 'n/a'}. Reviewer note: ${dto.note}`,
        });
        if (!res.revisionId || (res.outcome !== 'revision_added' && res.outcome !== 'historical_added')) {
          throw new ConflictException(`The file could not be stored as revision "${label}": ${res.reason}`);
        }
        resolvedRevisionId = res.revisionId;
        status = 'ACCEPTED_AS_REVISION';
      } else if (dto.revisionNumber) {
        throw new BadRequestException('A revision number is only used with ACCEPT_AS_REVISION.');
      }

      await sql`
        UPDATE site_drawing_revision_conflicts SET status = ${status}, resolved_by = ${userId}, resolved_at = now(),
          resolution_note = ${dto.note}, resolved_revision_id = ${resolvedRevisionId} WHERE id = ${conflictId}
      `;
      await sql`
        INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, source)
        VALUES (${companyId}, ${projectId}, ${userId}, ${`site_drawing.revision_conflict.${status.toLowerCase()}`}, 'site_drawing_revision_conflict', ${conflictId}, 'api')
      `;
    });
    const [item] = (await this.list(companyId, projectId)).filter((i) => i.id === conflictId);
    return item;
  }
}
