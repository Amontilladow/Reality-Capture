import { Injectable, NotFoundException } from '@nestjs/common';
import type { RfiAttachmentKind, RfiDocumentType } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { presignAttachmentUpload } from '../storage/presign-attachment-upload';
import { ATTACHMENT_MAX_SIZE, ATTACHMENT_ALLOWED_EXTENSIONS } from '../../common/constants/attachment-limits';
import { RfisService } from './rfis.service';
import type { RfiAttachmentUploadUrlDto } from './dto/rfi-attachment-upload-url.dto';
import type { AddRfiAttachmentDto } from './dto/add-rfi-attachment.dto';

/** rfi_attachments (migrations 027 and 028). */
export interface RfiAttachmentRow {
  id: string; rfiId: string; companyId: string; storageKey: string; filename: string; sizeBytes: number;
  uploadedBy: string; uploadedAt: Date; kind: RfiAttachmentKind; documentType: RfiDocumentType; documentTypeOther: string | null;
  revision: string | null; description: string | null; commentId: string | null;
}

// RFI attachments. Same presigned-PUT pattern, allow-list, and size cap as
// issues.service.ts's attachment methods; RFIs have no activity/comment
// thread to hang these off, so they're their own flat table
// (rfi_attachments) instead. Every RFI-scoped method calls
// RfisService.findOne() first, so the RFI must belong to the route's project.
@Injectable()
export class RfiAttachmentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly rfis: RfisService,
  ) {}

  async getAttachmentUploadUrl(companyId: string, projectId: string, dto: RfiAttachmentUploadUrlDto): Promise<{ uploadUrl: string; storageKey: string }> {
    return presignAttachmentUpload(this.storage, {
      companyId, projectId, folder: 'rfi-attachments', filename: dto.filename, sizeBytes: dto.sizeBytes,
      allowedExtensions: ATTACHMENT_ALLOWED_EXTENSIONS, maxBytes: ATTACHMENT_MAX_SIZE,
    });
  }

  // Step 2: client already PUT the bytes to `storageKey` from step 1;
  // this registers it as a new rfi_attachments row. kind/documentType/etc.
  // are all optional; omitting them keeps the DB defaults ('query'/'other')
  // from migration 028, so older callers that don't know about kinds yet
  // still work unchanged.
  async addAttachment(companyId: string, projectId: string, rfiId: string, userId: string, dto: AddRfiAttachmentDto): Promise<RfiAttachmentRow> {
    // The route's permission check covers :projectId only; findOne() confirms the RFI belongs to it.
    await this.rfis.findOne(companyId, projectId, rfiId);

    // Real post-upload size enforcement: the client-declared dto.sizeBytes
    // was only ever checked against the limit at upload-url time (see
    // getAttachmentUploadUrl() above); it is not trusted for persistence.
    // Ownership first (403, no storage access): a key outside this company/project must
    // never be read, registered or deleted. See storage-ownership.ts.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['rfi-attachments']);
    const actualSizeBytes = await verifyUploadedSize(this.storage, dto.storageKey, ATTACHMENT_MAX_SIZE, { noun: 'file', before: 'adding the attachment', limitFor: 'an attachment' });

    const [attachment] = await this.db.withTenant(companyId, sql => sql<RfiAttachmentRow[]>`
      INSERT INTO rfi_attachments (
        rfi_id, company_id, storage_key, filename, size_bytes, uploaded_by,
        kind, document_type, document_type_other, revision, description, comment_id
      ) VALUES (
        ${rfiId}, ${companyId}, ${dto.storageKey}, ${dto.filename}, ${actualSizeBytes}, ${userId},
        ${dto.kind ?? 'query'}, ${dto.documentType ?? 'other'}, ${dto.documentTypeOther ?? null},
        ${dto.revision ?? null}, ${dto.description ?? null}, ${dto.commentId ?? null}
      )
      RETURNING *
    `);
    return attachment;
  }

  async getAttachments(companyId: string, projectId: string, rfiId: string): Promise<(RfiAttachmentRow & { uploadedByName: string | null; attachmentReadUrl: string | undefined })[]> {
    // The RFI must belong to this project.
    await this.rfis.findOne(companyId, projectId, rfiId);
    const rows = await this.db.withTenant(companyId, sql => sql<(RfiAttachmentRow & { uploadedByName: string | null })[]>`
      SELECT ra.*, u.first_name || ' ' || u.last_name AS uploaded_by_name
      FROM rfi_attachments ra
      LEFT JOIN users u ON u.id = ra.uploaded_by
      WHERE ra.rfi_id = ${rfiId} AND ra.company_id = ${companyId}
      ORDER BY ra.uploaded_at DESC
    `);
    // Resolve storage keys to live presigned read URLs at read time;
    // never persist a URL that can expire, same convention as everywhere
    // else in this codebase.
    const urls = await this.storage.resolveUrls(rows.map(r => r.storageKey));
    return rows.map(r => ({ ...r, attachmentReadUrl: urls.get(r.storageKey) }));
  }

  async deleteAttachment(companyId: string, projectId: string, rfiId: string, attachmentId: string): Promise<{ message: string }> {
    // The RFI must belong to this project.
    await this.rfis.findOne(companyId, projectId, rfiId);
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM rfi_attachments
      WHERE id = ${attachmentId} AND rfi_id = ${rfiId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException(`Attachment ${attachmentId} not found.`);
    return { message: 'Attachment deleted.' };
  }
}
