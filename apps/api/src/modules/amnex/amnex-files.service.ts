import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AMNEX_FILE_EXTENSIONS, AMNEX_MAX_FILE_BYTES, type AmnexEntity, type AmnexFile } from '@engineeringos/types';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { AmnexCommonService, need, TABLES, type Ctx } from './amnex-common.service';
import { AmnexIncidentsService } from './amnex-incidents.service';
import type { FileRegisterDto, FileTargetDto } from './dto/amnex.dto';

/** Photos, videos and papers that support one record. Controlled documents belong in the Documents Hub. */
@Injectable()
export class AmnexFilesService {
  constructor(
    private readonly common: AmnexCommonService,
    private readonly storage: StorageService,
    private readonly incidents: AmnexIncidentsService,
  ) {}

  private async assertRecord(ctx: Ctx, entity: AmnexEntity, id: string): Promise<{ assigneeId?: string | null }> {
    if (entity === 'incident') await this.incidents.assertEvidence(ctx, id);
    const [row] = await this.common.run(ctx, (sql) => sql`SELECT * FROM ${sql(TABLES[entity])} WHERE id = ${id} AND project_id = ${ctx.projectId}`);
    if (!row) throw new NotFoundException('Record not found.');
    return row as { assigneeId?: string | null };
  }

  private async assertMayAdd(ctx: Ctx, entity: AmnexEntity, id: string): Promise<void> {
    const record = await this.assertRecord(ctx, entity, id);
    if (entity === 'action' && record.assigneeId === ctx.userId) return;
    need(ctx, entity === 'hazard' || entity === 'incident' ? 'report' : 'record');
  }

  private checkName(fileName: string): void {
    const ext = fileName.toLowerCase().split('.').pop() ?? '';
    if (!fileName.includes('.') || !(AMNEX_FILE_EXTENSIONS as readonly string[]).includes(ext)) {
      throw new BadRequestException(`Upload one of these file types: ${AMNEX_FILE_EXTENSIONS.join(', ')}.`);
    }
  }

  async uploadUrl(ctx: Ctx, dto: FileTargetDto) {
    this.checkName(dto.fileName);
    await this.assertMayAdd(ctx, dto.entityType, dto.entityId);
    return this.storage.getUploadUrl(this.storage.generateKey(ctx.companyId, ctx.projectId, 'amnex', dto.fileName), 'application/octet-stream');
  }

  async register(ctx: Ctx, dto: FileRegisterDto): Promise<AmnexFile[]> {
    this.checkName(dto.fileName);
    await this.assertMayAdd(ctx, dto.entityType, dto.entityId);
    assertStorageKeyOwnedBy(dto.storageKey, ctx.companyId, ctx.projectId, ['amnex']);
    const size = await verifyUploadedSize(this.storage, dto.storageKey, AMNEX_MAX_FILE_BYTES, { noun: 'file', before: 'adding it', limitFor: 'an attachment' });
    await this.common.run(ctx, async (sql) => {
      const [row] = await sql`
        INSERT INTO amnex_files (company_id, project_id, entity_type, entity_id, storage_key, file_name, size_bytes, note, uploaded_by)
        VALUES (${ctx.companyId}, ${ctx.projectId}, ${dto.entityType}, ${dto.entityId}, ${dto.storageKey}, ${dto.fileName}, ${size}, ${dto.note ?? null}, ${ctx.userId})
        ON CONFLICT (storage_key) DO NOTHING RETURNING id`;
      if (row) await this.common.event(sql, ctx, dto.entityType, dto.entityId, 'file_added', null, null, dto.fileName);
    });
    return this.list(ctx, dto.entityType, dto.entityId);
  }

  async list(ctx: Ctx, entity: AmnexEntity, id: string): Promise<AmnexFile[]> {
    await this.assertRecord(ctx, entity, id);
    const rows = await this.common.run(ctx, (sql) => sql<(Omit<AmnexFile, 'url'> & { storageKey: string })[]>`
      SELECT f.id, f.file_name, f.size_bytes, f.note, f.created_at, f.storage_key, u.first_name || ' ' || u.last_name AS uploaded_by_name
      FROM amnex_files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.entity_type = ${entity} AND f.entity_id = ${id} AND f.project_id = ${ctx.projectId}
      ORDER BY f.created_at`);
    return Promise.all(rows.map(async ({ storageKey, ...f }) => ({ ...f, sizeBytes: Number(f.sizeBytes), url: await this.storage.getReadUrl(storageKey) })));
  }

  /** Evidence is kept: only an HSE lead may take a wrong file off a record, and the history keeps its name. */
  async remove(ctx: Ctx, fileId: string): Promise<void> {
    if (!ctx.access.manage) throw new ForbiddenException('Only an HSE lead may remove evidence.');
    const key = await this.common.run(ctx, async (sql) => {
      const [row] = await sql<{ entityType: AmnexEntity; entityId: string; fileName: string; storageKey: string }[]>`
        DELETE FROM amnex_files WHERE id = ${fileId} AND project_id = ${ctx.projectId} RETURNING entity_type, entity_id, file_name, storage_key`;
      if (!row) throw new NotFoundException('File not found.');
      await this.common.event(sql, ctx, row.entityType, row.entityId, 'file_removed', null, null, row.fileName);
      return row.storageKey;
    });
    await this.storage.deleteIfExists(key);
  }
}
