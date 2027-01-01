import { Processor, Process, InjectQueue } from '@nestjs/bull';
import type { Job, Queue } from 'bull';
import { Logger } from '@nestjs/common';
import { IFC_PROCESSING_QUEUE, IFC_EDIT_JOB_NAME, IFC_PARSE_JOB_NAME } from '@engineeringos/types';
import type { IfcEditJobData, IfcParseJobData } from '@engineeringos/types';
import { StorageService } from '../storage/storage.service';
import { IfcRepositoryService } from './ifc-repository.service';
import { applyIfcEdits } from './edit/ifc-patcher';
import { errorMessage } from '../common/error-message';
import { ifcUserMessage } from '../common/ifc-user-error';

// Builds a new model version from an edit set: download the parent's
// original IFC, patch it (untouched entities copied byte-for-byte; see
// edit/ifc-patcher.ts), upload the result under the new version's own key,
// then queue the normal parse job for the new version. The parent's file
// and database rows are never touched.
@Processor(IFC_PROCESSING_QUEUE)
export class IfcEditProcessor {
  private readonly logger = new Logger(IfcEditProcessor.name);

  constructor(
    private readonly storage: StorageService,
    private readonly repo: IfcRepositoryService,
    @InjectQueue(IFC_PROCESSING_QUEUE) private readonly queue: Queue<IfcParseJobData>,
  ) {}

  @Process(IFC_EDIT_JOB_NAME)
  async handle(job: Job<IfcEditJobData>): Promise<void> {
    const { modelId, parentModelId, companyId, projectId, sourceStorageKey, targetStorageKey, edits } = job.data;
    this.logger.log(`Model ${modelId} — applying ${edits.length} edit(s) to parent ${parentModelId}.`);
    await this.repo.markEditStarted(companyId, modelId);
    let report: Record<string, unknown> | null = null;
    try {
      const downloaded = await this.storage.download(sourceStorageKey);
      // A view, not a copy: the file can be 100 MB+.
      const source = Buffer.from(downloaded.buffer, downloaded.byteOffset, downloaded.byteLength);
      await job.progress(20);
      const result = applyIfcEdits(source, edits);
      report = result.report as unknown as Record<string, unknown>;
      if (result.report.applied === 0) {
        const reasons = result.report.outcomes.slice(0, 3).map((o) => o.message).join(' ');
        await this.repo.saveEditFailure(companyId, modelId, `None of the changes could be applied. ${reasons}`.trim(), report);
        return; // a user-facing outcome, not a crash: don't retry
      }
      await job.progress(60);
      // Deleted meanwhile: do not store a file that nothing would point at.
      if (await this.repo.shouldStop(companyId, modelId)) return;
      await this.storage.uploadParts(targetStorageKey, result.parts, result.size, 'application/octet-stream');
      await this.repo.saveEditResult(companyId, modelId, targetStorageKey, report);
      const parseJob = await this.queue.add(
        IFC_PARSE_JOB_NAME,
        { modelId, companyId, projectId, storageKey: targetStorageKey },
        { jobId: `${modelId}:${Date.now()}` },
      );
      await this.repo.setJobId(companyId, modelId, String(parseJob.id));
      this.logger.log(`Model ${modelId} — edits applied (${result.report.applied} applied, ${result.report.skipped} skipped, ${result.report.durationMs} ms); parse job ${parseJob.id} queued.`);
      await job.progress(100);
    } catch (error) {
      const message = errorMessage(error);
      this.logger.error(`Model ${modelId} — applying edits failed: ${message}`, error instanceof Error ? error.stack : undefined);
      await this.repo.saveEditFailure(companyId, modelId, `Saving the edits failed. ${ifcUserMessage(error, 'applying_edits')}`, report).catch(() => undefined);
      throw error;
    }
  }
}
