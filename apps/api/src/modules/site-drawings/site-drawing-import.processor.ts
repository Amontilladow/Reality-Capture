import { createHash, randomUUID } from 'crypto';
import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { Logger } from '@nestjs/common';
import type { DocSource, ExtractedDrawingFields } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { AiClientService } from '../ai-client/ai-client.service';
import { SiteDrawingsService } from './site-drawings.service';
import type { SiteDrawingImportJob } from './site-drawing-import.service';
import { extractPdfEntriesFromZip, type ExtractedZipEntry } from './extraction/zip-extraction.util';
import { extractPdfEntriesFromRar } from './extraction/rar-extraction.util';
import { isConfidentExtraction } from './extraction/title-block-extractor';
import { extractDrawingFields } from './extraction/extract-drawing-fields';
import { resolveOrgMapping } from './extraction/org-mapping-lookup';
import { claimDrawingNumber, DRAWING_NUMBER_WS_PATTERN, rethrowAsDuplicateDrawingNumber } from './drawing-number';

// Outcomes of one file. A file whose drawing number already exists in the
// project (any revision, source, case or spacing) is NOT an outcome: it is
// rejected by throwing DuplicateDrawingNumberImportError, so nothing is
// stored, nothing is replaced, and the batch reports the number. Only a
// byte-identical re-upload of the current file is a quiet skip.
type ReconcileOutcome = 'created' | 'duplicate_skipped';

export class DuplicateDrawingNumberImportError extends Error {
  constructor(
    readonly filename: string, readonly attemptedNumber: string, readonly existingNumber: string,
    readonly existingTitle: string, readonly incomingRevision: string, readonly existingRevision?: string,
  ) {
    super(
      `"${filename}": drawing number "${attemptedNumber.trim()}" already exists as "${existingNumber}" (${existingTitle}`
      + `${existingRevision ? `, current revision ${existingRevision}` : ''}); rejected (incoming revision ${incomingRevision}). `
      + 'Use "Add Revision" on the existing drawing to issue a new revision.',
    );
  }
}

// Stands in for revision_number when extraction found none at all
// (site_drawing_revisions.revision_number is NOT NULL, so a literal
// schema NULL isn't an option without a migration -- this sentinel gives
// the same "we genuinely do not know" meaning without one). Deliberately
// NOT '1': a real, plausible-looking revision label is indistinguishable
// from a genuinely-read one anywhere it's displayed (the Register, the
// Review Queue, a drawing's own detail view), which is exactly what
// production data showed happening -- confirmed by hand, a drawing whose
// revision was never actually read was shown as "Rev. 1" with no visual
// difference from a confidently-extracted "1". Never a value
// compareRevisionOrder() can parse as a real label (not pure-numeric,
// not a letter, not a recognized prefixed-number shape), which is what
// keeps it out of current_revision_id on its own: chronology against it
// always comes back 'ambiguous', so canAutoPromote below is false by
// construction, with no separate special-case needed. Distinct from
// workflow_status's own literal 'UNKNOWN' (a status, not a label) used a
// few lines below, so the two concerns never read as the same sentinel.
const UNVERIFIED_REVISION_NUMBER = 'UNVERIFIED';

interface ImportBatchDbRow {
  id: string;
  storageKey: string;
  originalFilename: string;
  sourceSystem: DocSource;
  uploadedBy: string;
}

interface ExistingDrawingRow {
  id: string;
  drawingNumber: string;
  drawingTitle: string;
  currentRevisionId: string | null;
}

interface CurrentRevisionRow {
  id: string;
  revisionNumber: string;
  contentHash: string | null;
}

type ImportBatchStatus = 'COMPLETED' | 'PARTIAL' | 'FAILED';
interface ImportBatchCounts {
  fileCount: number; createdCount: number; revisionCount: number; conflictCount: number;
  skippedCount: number; errorCount: number; unsupportedCount: number;
}

// Runs in a Bull worker, same pattern as ImageProcessingProcessor/
// WebhookDeliveryProcessor; never blocks the request that uploaded the
// archive (brief section 2: "handle large packages through background
// processing, with progress, retry and error reporting").
//
// Per-file failures (a corrupt individual PDF, an extraction error) are
// caught and counted, never allowed to abort the rest of the batch;
// one bad file in a package of hundreds must not lose the other 399.
// A whole-batch failure (the archive itself won't open, storage is
// unreachable) fails the batch record and rethrows so Bull's own retry/
// backoff (3 attempts, exponential) takes over; this is the "retry
// logic" brief section 2 asks for, reused rather than reinvented.
@Processor('site-drawing-import')
export class SiteDrawingImportProcessor {
  private readonly logger = new Logger(SiteDrawingImportProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly aiClient: AiClientService,
    private readonly siteDrawings: SiteDrawingsService,
  ) {}

  @Process('process-import-batch')
  async handleImportBatch(job: Job<SiteDrawingImportJob>): Promise<void> {
    const { batchId, companyId, projectId } = job.data;
    await this.markStarted(companyId, batchId);

    let batch: ImportBatchDbRow;
    try {
      batch = await this.getBatch(companyId, batchId);
    } catch (err) {
      await this.finish(companyId, batchId, 'FAILED', this.emptyCounts(), this.describeError(err));
      throw err;
    }

    let entries: ExtractedZipEntry[];
    let unsupportedCount = 0;
    try {
      const archiveBuffer = await this.storage.download(batch.storageKey);
      const lowerFilename = batch.originalFilename.toLowerCase();
      if (lowerFilename.endsWith('.zip') || lowerFilename.endsWith('.rar')) {
        const extracted = lowerFilename.endsWith('.zip')
          ? await extractPdfEntriesFromZip(archiveBuffer)
          : await extractPdfEntriesFromRar(archiveBuffer);
        entries = extracted.entries;
        // Phase 5: a batch's own record should say how many entries the
        // archive actually held, not just how many PDFs were attempted --
        // skippedNonPdf/rejectedUnsafe were already computed by the
        // extractor but, before this, never surfaced past this function
        // at all.
        unsupportedCount = (extracted.skippedNonPdf?.length ?? 0) + (extracted.rejectedUnsafe?.length ?? 0);
      } else {
        entries = [{ filename: batch.originalFilename, buffer: archiveBuffer }];
      }
    } catch (err) {
      // The archive itself is unsafe/corrupt/unreadable; never a partial
      // success for something this fundamentally wrong (brief section 10:
      // "never silently fall back to a potentially stale/incomplete state").
      const counts = this.emptyCounts();
      const errorMessage = this.describeError(err);
      await this.finish(companyId, batchId, 'FAILED', counts, errorMessage);
      await this.notifyBatchComplete(companyId, projectId, batch, 'FAILED', counts, errorMessage);
      throw err;
    }

    let createdCount = 0, skippedCount = 0, errorCount = 0;
    const rejections: string[] = [];
    for (const entry of entries) {
      const startedAt = Date.now();
      try {
        const outcome = await this.processOneFile(companyId, projectId, batch, entry);
        if (outcome === 'created') createdCount++;
        else skippedCount++;
        // Phase 7: a per-file audit trail for every outcome, not just
        // failures (see describeFileOutcome).
        this.logger.log(this.describeFileOutcome(batch.id, companyId, projectId, entry.filename, outcome, Date.now() - startedAt));
      } catch (err) {
        errorCount++;
        if (err instanceof DuplicateDrawingNumberImportError || isDuplicateNumberConflict(err)) {
          rejections.push(this.describeError(err));
          this.logger.warn(`Import batch ${batch.id}: rejected duplicate drawing number: ${this.describeError(err)}`);
        } else {
          this.logger.warn(`Import batch ${batch.id}: failed to process "${entry.filename}": ${this.describeError(err)}`);
        }
      }
    }

    const counts: ImportBatchCounts = {
      fileCount: entries.length, createdCount, revisionCount: 0, conflictCount: 0, skippedCount, errorCount, unsupportedCount,
    };
    // COMPLETED only when every file succeeded outright with nothing left
    // to review; PARTIAL when some needed attention (an error, or a
    // conflict awaiting a human decision) but something still went
    // through cleanly; FAILED only when literally nothing could be
    // processed or confirmed.
    const nothingProcessed = createdCount + skippedCount === 0;
    const status: ImportBatchStatus = errorCount === 0 ? 'COMPLETED' : nothingProcessed ? 'FAILED' : 'PARTIAL';
    const otherErrors = errorCount - rejections.length;
    const errorMessage = errorCount > 0
      ? [
        rejections.length > 0 ? `${rejections.length} file(s) rejected because their drawing number already exists: ${rejections.slice(0, 10).join(' | ')}${rejections.length > 10 ? ` | (+${rejections.length - 10} more)` : ''}` : null,
        otherErrors > 0 ? `${otherErrors} of ${entries.length} file(s) could not be processed.` : null,
      ].filter(Boolean).join(' ')
      : null;
    await this.finish(companyId, batchId, status, counts, errorMessage);

    // Brief section 5: "Notify relevant users" -- the same expectation
    // SiteDrawingsService's own manual-upload and workflow-status paths
    // already meet, just never wired into this bulk path before. One
    // notification per BATCH, not per file: a 200-file import firing 200
    // separate notifications at every project member would be noise, not
    // a feature.
    await this.notifyBatchComplete(companyId, projectId, batch, status, counts, errorMessage);
  }

  private emptyCounts(): ImportBatchCounts {
    return { fileCount: 0, createdCount: 0, revisionCount: 0, conflictCount: 0, skippedCount: 0, errorCount: 0, unsupportedCount: 0 };
  }

  private async notifyBatchComplete(
    companyId: string, projectId: string, batch: ImportBatchDbRow, status: ImportBatchStatus, counts: ImportBatchCounts, errorMessage: string | null,
  ): Promise<void> {
    const title = status === 'FAILED' && counts.fileCount === 0
      ? `Import of "${batch.originalFilename}" failed: ${errorMessage ?? 'the archive could not be processed.'}`
      : `Import of "${batch.originalFilename}" ${status === 'COMPLETED' ? 'completed' : 'completed with items needing attention'}: `
        + `${counts.createdCount} new, ${counts.skippedCount} identical file(s) skipped`
        + `${counts.errorCount > 0 ? `, ${counts.errorCount} rejected or failed (duplicate drawing numbers are never added)` : ''}.`;

    await this.siteDrawings.notifyProjectMembers(companyId, projectId, batch.uploadedBy, {
      type: 'site_drawing_import_completed',
      title,
      resourceType: 'site_drawing_import_batch',
      resourceId: batch.id,
      priority: status === 'COMPLETED' ? 'normal' : 'high',
    });
  }

  private async processOneFile(companyId: string, projectId: string, batch: ImportBatchDbRow, entry: ExtractedZipEntry): Promise<ReconcileOutcome> {
    // The original consultant-issued file, preserved exactly as uploaded
    // (brief section 2): a new, dedicated storage key per drawing, same
    // convention registerDrawing() already uses for a direct upload.
    const storageKey = this.storage.generateKey(companyId, projectId, 'documents', entry.filename);
    await this.storage.upload(storageKey, entry.buffer, 'application/pdf');

    // Phase 4: once this file's bytes are in storage, any failure past
    // this point (extraction throwing, or reconcile()'s own DB error) must
    // not leave them there unreferenced forever -- the previous behavior
    // had no cleanup at all on this path (only the true-duplicate branch
    // inside reconcile() ever called deleteIfExists). A CONFLICT outcome
    // is NOT a failure here: reconcile() always either returns normally
    // (including 'conflict', which legitimately keeps the file, per Phase
    // 1's "preserve the uploaded original PDF") or throws; only a throw
    // reaches this catch.
    try {
      // Embedded-text-first, OCR-fallback (Decision 1 steps 1-2): shared with
      // SiteDrawingsService.extractFields() (the single manual-upload path)
      // via extractDrawingFields() -- same pipeline either way. An
      // AI-service outage/timeout degrades to NEEDS_REVIEW (fields stays
      // null), never allowed to fail the whole file, let alone the batch
      // (brief: "if existing infrastructure cannot support reliable
      // processing, report the limitation"; this file's own
      // extraction_status is that report, not a thrown error).
      const { fields, pageCount } = await extractDrawingFields(this.storage, this.aiClient, companyId, projectId, storageKey, entry.buffer, entry.filename);

      // The file's own byte-for-byte identity, independent of anything
      // extraction found (or failed to find) -- see reconcile()'s own
      // comment on why this, not the extracted revision number, is what
      // decides whether a reimport is a duplicate.
      const contentHash = createHash('sha256').update(entry.buffer).digest('hex');

      return await this.reconcile(companyId, projectId, batch, entry.filename, storageKey, entry.buffer.length, contentHash, fields, pageCount);
    } catch (err) {
      try {
        await this.storage.deleteIfExists(storageKey);
        this.logger.log(`Import batch ${batch.id}: cleaned up orphaned storage object "${storageKey}" after "${entry.filename}" failed to process.`);
      } catch (cleanupErr) {
        // Never let a cleanup failure mask the original error, but keep
        // enough to investigate the leaked object later (Phase 4: "log
        // cleanup success or failure... preserve sufficient information
        // to investigate failed cleanup operations").
        this.logger.warn(`Import batch ${batch.id}: failed to clean up storage object "${storageKey}" after "${entry.filename}" failed to process: ${this.describeError(cleanupErr)}`);
      }
      throw err;
    }
  }

  private async reconcile(
    companyId: string, projectId: string, batch: ImportBatchDbRow, filename: string, storageKey: string, fileSizeBytes: number,
    contentHash: string, fields: ExtractedDrawingFields | null, pageCount: number | null,
  ): Promise<ReconcileOutcome> {
    const filenameWithoutExtension = filename.replace(/\.pdf$/i, '');
    const drawingNumber = fields?.drawingNumber ?? filenameWithoutExtension;
    const drawingTitle = fields?.drawingTitle ?? filenameWithoutExtension;
    const revisionNumber = fields?.revisionNumber ?? UNVERIFIED_REVISION_NUMBER;
    // Second, independent check at the insert boundary itself -- not a
    // substitute for extractDate()'s own calendar-validity check
    // (title-block-extractor.ts, commit 13360bd), a backstop for it. That
    // fix addressed one specific date shape ("60/90/2025") and the same
    // handful of files crashed again in production with the identical
    // `RangeError: Invalid time value` afterwards, proving some other
    // garbled-OCR shape still gets past the regex-based check. Rather than
    // chase the exact string a regex missed, this makes the one thing that
    // actually throws -- the postgres driver's `new Date(value)
    // .toISOString()` call when serializing a SQL DATE parameter --
    // impossible to reach with a bad value, by doing that same conversion
    // here first and discarding the value (never throwing) if it fails.
    // Matches how every other uncertain field already behaves (drawingNumber/
    // drawingTitle fall back to the filename, confidence degrades to
    // NEEDS_REVIEW): an extraction that couldn't produce a real date is
    // "no date found," never a crash that aborts the whole file.
    const issueDate = fields?.issueDate && !Number.isNaN(new Date(fields.issueDate).getTime()) ? fields.issueDate : null;
    // Never inferred as MANUAL: an import always went through extraction
    // (even a fallback-to-filename case), so 'MANUAL' (reserved for a
    // human directly typing values in the register UI) would misrepresent
    // its origin.
    let baseExtractionStatus: 'CONFIRMED' | 'NEEDS_REVIEW' = fields && isConfidentExtraction(fields) ? 'CONFIRMED' : 'NEEDS_REVIEW';

    // Phase 6 (multi-page PDFs): this pipeline only ever reads page 1 (see
    // extraction/extract-drawing-fields.ts's own comment on why). A
    // single-page file is
    // exactly what every title block this architecture was built against
    // looks like; a multi-page one might be a multi-sheet set this
    // pipeline would otherwise silently treat as a single drawing with
    // its later pages never looked at. Never auto-split into one drawing
    // per page (a legitimate multi-page drawing -- e.g. a sheet plus a
    // schedule continuation -- is NOT four drawings just because it has
    // four pages); instead this degrades confidence so a human notices
    // and checks, without blocking the import or guessing a split.
    let multiPageNote: string | null = null;
    if (pageCount !== null && pageCount > 1) {
      baseExtractionStatus = 'NEEDS_REVIEW';
      multiPageNote = `This PDF has ${pageCount} pages; only page 1 was read for extraction. Verify the drawing number/title, and check whether this file actually contains more than one independently-numbered sheet.`;
    }

    return this.db.withTenant(companyId, async (sql) => {
      // Drawing Number is unique per project regardless of revision, source
      // provider, letter case or stray whitespace (drawing-number.ts). The
      // claim takes a per-number advisory lock first, so two imports (or an
      // import and a manual upload) racing on the same number cannot both
      // pass the check. A match is NEVER attached as a new revision and
      // never replaces anything here: revisions of an existing drawing are
      // added explicitly ("Add Revision"), not inferred from a re-upload.
      const [existing] = await sql<ExistingDrawingRow[]>`
        SELECT id, drawing_number, drawing_title, current_revision_id FROM site_drawings
        WHERE project_id = ${projectId} AND lower(btrim(regexp_replace(drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g'))) = lower(btrim(regexp_replace(${drawingNumber}::text, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        LIMIT 1
      `;

      if (existing) {
        // "Repeated packages containing previously imported drawings": the
        // exact same file again is a harmless skip, detected by content
        // hash, never by the extracted revision label (a failed extraction
        // falls back to UNVERIFIED_REVISION_NUMBER, which proves nothing).
        const [currentRevision] = existing.currentRevisionId
          ? await sql<CurrentRevisionRow[]>`SELECT id, revision_number, content_hash FROM site_drawing_revisions WHERE id = ${existing.currentRevisionId}`
          : [];
        if (currentRevision && currentRevision.contentHash === contentHash) {
          await this.storage.deleteIfExists(storageKey);
          return 'duplicate_skipped';
        }
        // Different content under an existing number (another revision, a
        // different drawing that extracted the same number, a different
        // source): rejected. Throwing makes processOneFile() remove the
        // just-uploaded object, and the batch reports the number.
        throw new DuplicateDrawingNumberImportError(filename, drawingNumber, existing.drawingNumber, existing.drawingTitle, revisionNumber, currentRevision?.revisionNumber);
      }

      await claimDrawingNumber(sql, projectId, drawingNumber);

      // Master spec section 4: resolve originator/subcontractor from the
      // project's own org mapping, matched against this drawing's
      // number; never guessed from title-block text directly.
      const mapped = await resolveOrgMapping(sql, projectId, drawingNumber);
      const [drawing] = await sql<{ id: string }[]>`
        INSERT INTO site_drawings (
          company_id, project_id, drawing_number, drawing_title, discipline, originator, responsible_subcontractor,
          source_provider, source_file_id, current_workflow_status
        )
        VALUES (
          ${companyId}, ${projectId}, ${drawingNumber}, ${drawingTitle}, ${fields?.discipline ?? null},
          ${mapped.originator ?? null}, ${mapped.responsibleSubcontractor ?? null},
          ${batch.sourceSystem}, ${randomUUID()}, 'UNKNOWN'
        )
        RETURNING id
      `;
      const [revision] = await sql<{ id: string }[]>`
        INSERT INTO site_drawing_revisions (
          company_id, project_id, drawing_id, revision_number, workflow_status, issue_date, storage_key, file_size_bytes,
          content_hash, synchronization_status, extraction_status, extracted_fields_raw, import_batch_id, uploaded_by, review_notes
        ) VALUES (
          ${companyId}, ${projectId}, ${drawing.id}, ${revisionNumber}, 'UNKNOWN', ${issueDate}, ${storageKey}, ${fileSizeBytes},
          ${contentHash}, 'NOT_APPLICABLE', ${baseExtractionStatus}, ${sql.json(toJsonSafe(fields))}, ${batch.id}, ${batch.uploadedBy ?? null},
          ${multiPageNote}
        ) RETURNING id
      `;
      await sql`UPDATE site_drawings SET current_revision_id = ${revision.id} WHERE id = ${drawing.id}`;
      return 'created';
    }).catch((err) => rethrowAsDuplicateDrawingNumber(err, drawingNumber));
  }

  private async getBatch(companyId: string, batchId: string): Promise<ImportBatchDbRow> {
    const [row] = await this.db.withTenant(companyId, sql => sql<ImportBatchDbRow[]>`
      SELECT id, storage_key, original_filename, source_system, uploaded_by FROM site_drawing_import_batches WHERE id = ${batchId}
    `);
    if (!row) throw new Error(`Import batch ${batchId} not found.`);
    return row;
  }

  private async markStarted(companyId: string, batchId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_import_batches SET status = 'PROCESSING', started_at = now() WHERE id = ${batchId}
    `);
  }

  private async finish(
    companyId: string, batchId: string, status: ImportBatchStatus, counts: ImportBatchCounts, errorMessage: string | null,
  ): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE site_drawing_import_batches SET
        status = ${status}, file_count = ${counts.fileCount}, created_count = ${counts.createdCount},
        revision_count = ${counts.revisionCount}, conflict_count = ${counts.conflictCount}, skipped_count = ${counts.skippedCount},
        error_count = ${counts.errorCount}, unsupported_count = ${counts.unsupportedCount},
        error_message = ${errorMessage}, finished_at = now()
      WHERE id = ${batchId}
    `);
  }

  private describeError(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  // Phase 7 (auditability): one structured line per successfully-processed
  // file -- batch/project context, what was extracted, and the outcome --
  // so "why did this file end up a duplicate/conflict/new drawing" can be
  // answered from logs after the fact. Never logs raw page text or the
  // file's own bytes, only the already-structured fields the pipeline
  // itself derived; company/project scoping here is the same tenant
  // context every other log line in this processor already carries
  // (the batch/company/project ids), never a cross-tenant dump.
  private describeFileOutcome(batchId: string, companyId: string, projectId: string, filename: string, outcome: ReconcileOutcome, durationMs: number): string {
    return `Import batch ${batchId} (company ${companyId}, project ${projectId}): "${filename}" -> ${outcome} (${durationMs}ms)`;
  }
}

function isDuplicateNumberConflict(err: unknown): boolean {
  return (err as { response?: { code?: string } } | null)?.response?.code === 'DUPLICATE_DRAWING_NUMBER';
}

// sql.json()'s JSONValue type needs an index signature a plain interface
// can't structurally satisfy; same boundary TenancyService.
// updateSettings() already documents. Also handles null directly (no
// extraction at all), since sql.json(null) is itself a valid jsonb NULL.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toJsonSafe(fields: ExtractedDrawingFields | null): any {
  return fields;
}
