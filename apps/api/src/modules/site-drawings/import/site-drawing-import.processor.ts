import { createHash } from 'crypto';
import { mkdtemp, mkdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { Logger } from '@nestjs/common';
import type { ContractorPartyType, DocSource, DocumentCategory, ExtractedDrawingFields } from '@engineeringos/types';
import { DatabaseService } from '../../../database/database.service';
import { StorageService } from '../../storage/storage.service';
import { AiClientService } from '../../ai-platform/ai-service-client/ai-client.service';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingWatchersService } from '../site-drawing-watchers.service';
import type { SiteDrawingImportJob } from './site-drawing-import.service';
import { openPdfEntriesFromZip, type ExtractedZipEntry, type LazyArchiveEntry } from '../extraction/zip-extraction.util';
import { openPdfEntriesFromRar } from '../extraction/rar-extraction.util';
import { isConfidentExtraction } from '../extraction/title-block-extractor';
import { extractDrawingFields } from '../extraction/extract-drawing-fields';
import { revisionFromFilename } from '../extraction/filename-revision';
import { reconcileWithFilename } from '../extraction/filename-identity';
import { rethrowAsDuplicateDrawingNumber } from '../drawing-number';
import { resolveIncomingRevision, type ResolutionOutcome } from '../drawing-identity';
import { errorMessage } from '../../../common/exceptions/error-message';

// Outcomes of one file, as decided by the central drawing-identity resolver
// (drawing-identity.ts). A file never decides on its own whether a drawing
// record exists: project + normalised Drawing Number does, whatever source
// or upload method delivered it.
type ReconcileOutcome = ResolutionOutcome;

interface ImportBatchDbRow {
  id: string;
  storageKey: string;
  originalFilename: string;
  sourceSystem: DocSource;
  uploadedBy: string;
  // Projects Documents Hub (migration 132): read from the batch row, never from the job data, so a retried or
  // recovered job files every document in the same category, under the same contractor and discipline.
  documentCategory?: DocumentCategory | null;
  contractorId?: string | null;
  submissionType?: ContractorPartyType | null;
  discipline?: string | null;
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
    private readonly watchers: SiteDrawingWatchersService,
  ) {}

  @Process('process-import-batch')
  async handleImportBatch(job: Job<SiteDrawingImportJob>): Promise<void> {
    const { batchId, companyId } = job.data;
    await this.markStarted(companyId, batchId);

    let batch: ImportBatchDbRow;
    try {
      batch = await this.getBatch(companyId, batchId);
    } catch (err) {
      await this.finish(companyId, batchId, 'FAILED', this.emptyCounts(), this.describeError(err));
      throw err;
    }

    // The package is kept on disk and unpacked one file at a time: holding a large archive and all its drawings
    // in memory would take the whole API down with it.
    const workDir = await mkdtemp(path.join(tmpdir(), 'drawing-import-'));
    let archive: { entries: LazyArchiveEntry[]; close: () => Promise<void> } | null = null;
    try {
      await this.importEntries(job, batch, workDir, (opened) => { archive = opened; });
    } finally {
      await (archive as { close: () => Promise<void> } | null)?.close();
      await rm(workDir, { recursive: true, force: true });
    }
  }

  private async importEntries(
    job: Job<SiteDrawingImportJob>,
    batch: ImportBatchDbRow,
    workDir: string,
    opened: (archive: { entries: LazyArchiveEntry[]; close: () => Promise<void> }) => void,
  ): Promise<void> {
    const { batchId, companyId, projectId } = job.data;
    let entries: LazyArchiveEntry[];
    let unsupportedCount = 0;
    try {
      const lowerFilename = batch.originalFilename.toLowerCase();
      const isZip = lowerFilename.endsWith('.zip');
      if (isZip || lowerFilename.endsWith('.rar')) {
        const archivePath = path.join(workDir, isZip ? 'package.zip' : 'package.rar');
        await this.storage.downloadToFile(batch.storageKey, archivePath);
        let listing;
        if (isZip) {
          listing = await openPdfEntriesFromZip(archivePath);
        } else {
          const unpacked = path.join(workDir, 'unpacked');
          await mkdir(unpacked);
          listing = await openPdfEntriesFromRar(archivePath, unpacked);
        }
        opened(listing);
        entries = listing.entries;
        // A batch's own record should say how many entries the
        // archive actually held, not just how many PDFs were attempted --
        // skippedNonPdf/rejectedUnsafe were already computed by the
        // extractor but, before this, never surfaced past this function
        // at all.
        unsupportedCount = (listing.skippedNonPdf?.length ?? 0) + (listing.rejectedUnsafe?.length ?? 0);
      } else {
        const buffer = await this.storage.download(batch.storageKey);
        entries = [{ filename: batch.originalFilename, read: async () => buffer }];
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

    let createdCount = 0, revisionCount = 0, conflictCount = 0, skippedCount = 0, errorCount = 0;
    for (const entry of entries) {
      const startedAt = Date.now();
      try {
        const outcome = await this.processOneFile(companyId, projectId, batch, { filename: entry.filename, buffer: await entry.read() });
        if (outcome === 'created') createdCount++;
        else if (outcome === 'revision_added' || outcome === 'historical_added') revisionCount++;
        else if (outcome === 'conflict') conflictCount++;
        else skippedCount++;
        this.logger.log(this.describeFileOutcome(batch.id, companyId, projectId, entry.filename, outcome, Date.now() - startedAt));
      } catch (err) {
        errorCount++;
        this.logger.warn(`Import batch ${batch.id}: failed to process "${entry.filename}": ${this.describeError(err)}`);
      }
    }

    const counts: ImportBatchCounts = {
      fileCount: entries.length, createdCount, revisionCount, conflictCount, skippedCount, errorCount, unsupportedCount,
    };
    // COMPLETED only when every file succeeded outright with nothing left to
    // review; PARTIAL when some needed attention (an error, or a conflict
    // awaiting a human decision) but something still went through; FAILED
    // only when literally nothing could be processed.
    const nothingProcessed = createdCount + revisionCount + conflictCount + skippedCount === 0;
    const status: ImportBatchStatus = errorCount === 0 && conflictCount === 0 ? 'COMPLETED' : nothingProcessed ? 'FAILED' : 'PARTIAL';
    const errorMessage = errorCount > 0 ? `${errorCount} of ${entries.length} file(s) could not be processed.` : null;
    await this.finish(companyId, batchId, status, counts, errorMessage);

    // Brief section 5: "Notify relevant users" -- the same expectation
    // SiteDrawingsService's own manual-upload and workflow-status paths
    // already meet, just never wired into this bulk path before. One
    // notification per BATCH, not per file: a 200-file import firing 200
    // separate notifications at every project member would be noise, not
    // a feature.
    // The batch's per-drawing change events are committed; the worker now delivers them as ONE group (one
    // grouped in-app item and one WhatsApp summary per project member, however many drawings changed).
    await this.siteDrawings.afterDrawingChanges(companyId, batch.id);
    await this.notifyBatchComplete(companyId, projectId, batch, status, counts, errorMessage);
  }

  private emptyCounts(): ImportBatchCounts {
    return { fileCount: 0, createdCount: 0, revisionCount: 0, conflictCount: 0, skippedCount: 0, errorCount: 0, unsupportedCount: 0 };
  }

  private async notifyBatchComplete(
    companyId: string, projectId: string, batch: ImportBatchDbRow, status: ImportBatchStatus, counts: ImportBatchCounts, errorMessage: string | null,
  ): Promise<void> {
    // Project members hear about real drawing changes from the change events. This job-status message (counts,
    // failures, items needing review) is operational, so it goes only to the person who ran the import, and
    // nothing at all when nothing changed or needs attention.
    if (status === 'COMPLETED' && counts.createdCount + counts.revisionCount === 0) return;
    await this.watchers.notifyUser(companyId, projectId, batch.uploadedBy, {
      type: 'site_drawing_import_completed', title: this.importTitle(batch, status, counts, errorMessage),
      resourceType: 'site_drawing_import_batch', resourceId: batch.id, priority: status === 'COMPLETED' ? 'normal' : 'high',
      oncePerResource: true,
    });
  }

  private importTitle(batch: ImportBatchDbRow, status: ImportBatchStatus, counts: ImportBatchCounts, errorMessage: string | null): string {
    return status === 'FAILED' && counts.fileCount === 0
      ? `Import of "${batch.originalFilename}" failed: ${errorMessage ?? 'the archive could not be processed.'}`
      : `Import of "${batch.originalFilename}" ${status === 'COMPLETED' ? 'completed' : 'completed with items needing attention'}: `
        + `${counts.createdCount} new ${(batch.documentCategory ?? 'SITE_DRAWING') === 'SITE_DRAWING' ? 'drawing' : 'document'}(s), ${counts.revisionCount} new revision(s), ${counts.skippedCount} unchanged file(s) skipped`
        + `${counts.conflictCount > 0 ? `, ${counts.conflictCount} needing review` : ''}${counts.errorCount > 0 ? `, ${counts.errorCount} failed` : ''}.`;
  }

  private async processOneFile(companyId: string, projectId: string, batch: ImportBatchDbRow, entry: ExtractedZipEntry): Promise<ReconcileOutcome> {
    // The original consultant-issued file, preserved exactly as uploaded
    // (brief section 2): a new, dedicated storage key per drawing, same
    // convention registerDrawing() already uses for a direct upload.
    const storageKey = this.storage.generateKey(companyId, projectId, 'documents', entry.filename);
    await this.storage.upload(storageKey, entry.buffer, 'application/pdf');

    // Once this file's bytes are in storage, any failure past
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
      const extracted = await extractDrawingFields(this.storage, this.aiClient, companyId, projectId, storageKey, entry.filename);
      const { pageCount, extractionFailed } = extracted;
      // A file named "<number>[<rev>].pdf" decides its own drawing number and revision; the title block is the
      // cross-check, and a disagreement goes to review with the reason (22 Dec 2026).
      const named = reconcileWithFilename(extracted.fields, entry.filename);
      const fields = named.fields;

      // The file's own byte-for-byte identity, independent of anything
      // extraction found (or failed to find) -- see reconcile()'s own
      // comment on why this, not the extracted revision number, is what
      // decides whether a reimport is a duplicate.
      const contentHash = createHash('sha256').update(entry.buffer).digest('hex');

      // Only when the drawing itself shows no revision: a revision written in the file name is offered as a
      // hint, never as a confirmed value (reconcile() sends the drawing to review when it is used).
      const revisionFromName = fields?.revisionNumber ? null : revisionFromFilename(entry.filename);

      return await this.reconcile(companyId, projectId, batch, entry.filename, storageKey, entry.buffer.length, contentHash, fields, pageCount, { revisionFromName, extractionFailed: extractionFailed === true, filenameNote: named.reviewNote });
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
    hints: { revisionFromName: string | null; extractionFailed: boolean; filenameNote?: string | null } = { revisionFromName: null, extractionFailed: false },
  ): Promise<ReconcileOutcome> {
    const filenameWithoutExtension = filename.replace(/\.pdf$/i, '');
    const drawingNumber = fields?.drawingNumber ?? filenameWithoutExtension;
    const drawingTitle = fields?.drawingTitle ?? filenameWithoutExtension;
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

    const notes: string[] = [];
    if (hints.filenameNote) {
      baseExtractionStatus = 'NEEDS_REVIEW';
      notes.push(hints.filenameNote);
    }
    if (multiPageNote) notes.push(multiPageNote);
    if (hints.extractionFailed) {
      baseExtractionStatus = 'NEEDS_REVIEW';
      notes.push('The drawing could not be read because the AI reading service was unavailable, even after retrying. Nothing was extracted. Use Re-extract on this drawing, or enter the details by hand.');
    }
    const revisionNumber = fields?.revisionNumber ?? hints.revisionFromName ?? null;
    if (!fields?.revisionNumber && hints.revisionFromName) {
      baseExtractionStatus = 'NEEDS_REVIEW';
      notes.push(`The drawing shows no revision. "${hints.revisionFromName}" was taken from the file name. Check it against the title block.`);
    }

    return this.db.withTenant(companyId, async (sql) => {
      // Site Drawings keep the discipline read from the title block. Other categories file every document under
      // the contractor and discipline tab chosen for the package (the database checks the same rules).
      const category = batch.documentCategory ?? 'SITE_DRAWING';
      const isDrawing = category === 'SITE_DRAWING';
      const res = await resolveIncomingRevision(sql, {
        companyId, projectId, origin: 'import', drawingNumber, drawingTitle,
        discipline: isDrawing ? (fields?.discipline ?? null) : (batch.discipline ?? null),
        ...(isDrawing ? {} : { documentCategory: category, contractorId: batch.contractorId ?? null, submissionType: batch.submissionType ?? null }),
        revisionNumber, revisionUnconfirmed: !fields?.revisionNumber && !!hints.revisionFromName,
        // A file arrives without a consultant decision: it enters review. Never an invented approval.
        workflowStatus: 'UNDER_REVIEW', issueDate, fileSizeBytes, contentHash, storageKey,
        sourceProvider: batch.sourceSystem, uploadedBy: batch.uploadedBy ?? null, importBatchId: batch.id,
        extractionStatus: baseExtractionStatus, extractedFieldsRaw: fields, reviewNote: notes.length ? notes.join(' ') : null,
        extracted: fields,
      });
      return res;
    }).then(async (res) => {
      // The resolver kept no revision for this object (identical re-upload): remove the orphan.
      if (res.uploadedFileUnused) await this.storage.deleteIfExists(storageKey);
      return res.outcome;
    }).catch((err) => rethrowAsDuplicateDrawingNumber(err, drawingNumber));
  }

  private async getBatch(companyId: string, batchId: string): Promise<ImportBatchDbRow> {
    const [row] = await this.db.withTenant(companyId, sql => sql<ImportBatchDbRow[]>`
      SELECT id, storage_key, original_filename, source_system, uploaded_by, document_category, contractor_id, submission_type, discipline
      FROM site_drawing_import_batches WHERE id = ${batchId}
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
    return errorMessage(err);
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
