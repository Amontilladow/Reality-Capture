import { Processor, Process, OnQueueFailed } from '@nestjs/bull';
import type { Job } from 'bull';
import { Logger } from '@nestjs/common';
import {
  IFC_PROCESSING_QUEUE,
  IFC_PARSE_JOB_NAME,
  IFC_PROCESSING_STAGES,
  IFC_PROCESSING_STOPPED_MESSAGE,
  IFC_JOB_ID_STOP_FOR_DELETE,
  IFC_STOPPED_FOR_DELETE_MESSAGE,
} from '@engineeringos/types';
import type { IfcParseJobData, IfcProcessingStage } from '@engineeringos/types';
import { StorageService } from '../storage/storage.service';
import { IfcParserService } from './ifc-parser.service';
import { IfcFragmentsService } from './ifc-fragments.service';
import { IfcRepositoryService } from './ifc-repository.service';
import { IfcReportService } from './ifc-report.service';
import { JobMetrics } from './job-metrics';
import { digest, captureGenerationVersions, type GenerationVersions } from './provenance.util';
import { errorMessage } from '../common/error-message';
import { ifcUserMessage, noViewWarning, skippedElementWarning, NO_FINGERPRINT_WARNING } from '../common/ifc-user-error';

// Elements are extracted and written in fixed-size batches so memory use
// stays bounded by batch size, not total element count; see
// IFC_ARCHITECTURE_PROPOSAL.md and engineering-review/archive/MASTER_BACKLOG.md for why this is the
// realistic scalability lever available on top of web-ifc's synchronous,
// whole-file-open API.
const ELEMENT_BATCH_SIZE = 200;
// How often a long stage writes to the model row, which the page polls and the API uses to tell a live import from a dead one.
const HEARTBEAT_MS = 2000;
const percentAtStage = (stage: IfcProcessingStage) => Math.round(((IFC_PROCESSING_STAGES.indexOf(stage) + 1) / IFC_PROCESSING_STAGES.length) * 100);

/** Thrown inside a stage so that its transaction rolls back and releases the model's row. */
class StoppedForDelete extends Error {}

@Processor(IFC_PROCESSING_QUEUE)
export class IfcProcessingProcessor {
  private readonly logger = new Logger(IfcProcessingProcessor.name);

  constructor(
    private readonly storage: StorageService,
    private readonly parser: IfcParserService,
    private readonly fragments: IfcFragmentsService,
    private readonly repo: IfcRepositoryService,
    private readonly report: IfcReportService,
  ) {}

  // The catch in handle() never runs when the worker process dies (out of
  // memory, restart): Bull later fails the stalled job itself and only raises
  // this event. It covers every job on this queue, edit jobs included.
  @OnQueueFailed()
  async onJobFailed(job: Job<IfcParseJobData> | null, error: Error): Promise<void> {
    if (!job) return;
    try {
      // Between attempts the job is 'delayed'; only the last failure counts.
      if ((await job.getState()) !== 'failed') return;
      const message = error.message.includes('stalled') ? IFC_PROCESSING_STOPPED_MESSAGE : error.message;
      await this.repo.markFailedIfUnfinished(job.data.companyId, job.data.modelId, String(job.id), message);
    } catch (markError) {
      this.logger.error(`Model ${job.data.modelId} — could not record job failure: ${errorMessage(markError)}`);
    }
  }

  // Changes nothing when the model is already gone, or has been queued again since.
  private async stopForDelete(companyId: string, modelId: string): Promise<void> {
    this.logger.log(`Model ${modelId} — being deleted, import stopped.`);
    await this.repo.markFailedIfUnfinished(companyId, modelId, IFC_JOB_ID_STOP_FOR_DELETE, IFC_STOPPED_FOR_DELETE_MESSAGE);
  }

  @Process(IFC_PARSE_JOB_NAME)
  async handle(job: Job<IfcParseJobData>): Promise<void> {
    const { modelId, companyId, projectId, storageKey } = job.data;
    // Deleted while it waited in the queue: nothing to import, and nothing a retry could change.
    if (await this.repo.shouldStop(companyId, modelId)) {
      await this.stopForDelete(companyId, modelId);
      return;
    }
    const metrics = new JobMetrics(modelId);
    metrics.logJobStart();

    const model = await this.repo.getModel(companyId, modelId);
    await this.repo.markJobStarted(companyId, modelId);

    const stageDone = (stage: IfcProcessingStage) => this.repo.isStageComplete(model, stage);
    const stopIfDeleting = async () => {
      if (await this.repo.shouldStop(companyId, modelId)) throw new StoppedForDelete('The model is being deleted.');
    };
    const reportProgress = async (stage: IfcProcessingStage) => {
      await stopIfDeleting();
      currentStage = stage;
      const percent = percentAtStage(stage);
      await this.repo.updateProgress(companyId, modelId, stage, percent);
      await job.progress(percent);
    };

    let api: import('web-ifc').IfcAPI | null = null;
    // Kept for the failure message: what was running, and the file it was running on.
    let currentStage: IfcProcessingStage = 'downloading';
    let source: Uint8Array | undefined;
    let ifcModelId: number | null = null;
    let elementCount = 0;
    let fragmentsSizeBytes: number | undefined;
    let fragmentsStorageKey: string | undefined;
    let sourceSha256: string | undefined;
    let sourceSizeBytes: number | undefined;
    let fragmentsSha256: string | undefined;
    let versions: GenerationVersions | null = null;
    const objectCounts: Record<string, number> = {};
    let spatialCounts = { sites: 0, buildings: 0, storeys: 0, spaces: 0 };
    let propertiesCount = 0;
    let quantitiesCount = 0;
    let materialsCount = 0;
    let relationshipsCount = 0;

    try {
      // ── downloading + parsing: always re-run every attempt (cheap,
      // side-effect-free) rather than tracked in stage_completion. ────────
      metrics.startStage('downloading');
      await reportProgress('downloading');
      const bytes = await this.storage.download(storageKey);
      source = bytes;
      // Provenance metadata is best-effort: a hashing/version-detection
      // failure must never fail the actual import. Degrade to NULL and
      // keep going rather than letting either of these throw out of the
      // handler entirely (which would skip markFailed and leave the model
      // stuck in 'processing').
      try {
        const sourceDigest = digest(bytes);
        sourceSha256 = sourceDigest.sha256;
        sourceSizeBytes = sourceDigest.sizeBytes;
        versions = captureGenerationVersions();
      } catch (error) {
        metrics.warnings.push(NO_FINGERPRINT_WARNING);
        this.logger.warn(`Model ${modelId} — provenance capture failed, continuing without it: ${errorMessage(error)}`);
      }
      metrics.endStage('downloading');

      metrics.startStage('parsing');
      await reportProgress('parsing');
      const opened = await this.parser.openModel(bytes);
      api = opened.api;
      ifcModelId = opened.modelId;
      const walk = await this.parser.walkHierarchy(api, ifcModelId);
      metrics.endStage('parsing');

      spatialCounts = {
        sites: walk.spatialNodes.filter((n) => n.ifcType === 'IFCSITE').length,
        buildings: walk.spatialNodes.filter((n) => n.ifcType === 'IFCBUILDING').length,
        storeys: walk.spatialNodes.filter((n) => n.ifcType === 'IFCBUILDINGSTOREY').length,
        spaces: walk.spatialNodes.filter((n) => n.ifcType === 'IFCSPACE').length,
      };
      for (const el of walk.elementSkeletons) {
        objectCounts[el.ifcType] = (objectCounts[el.ifcType] ?? 0) + 1;
      }
      elementCount = walk.elementSkeletons.length;

      // ── extracting_hierarchy ─────────────────────────────────────────
      let spatialNodeIdByGuid = new Map<string, string>();
      if (!stageDone('extracting_hierarchy')) {
        metrics.startStage('extracting_hierarchy');
        await reportProgress('extracting_hierarchy');
        await this.repo.runStage(companyId, modelId, 'extracting_hierarchy', async (sql) => {
          await this.repo.removeStaleResults(
            sql, companyId, modelId,
            walk.spatialNodes.map((n) => n.ifcGuid),
            walk.elementSkeletons.map((s) => s.guid),
          );
          spatialNodeIdByGuid = await this.repo.insertSpatialNodes(sql, companyId, modelId, walk.spatialNodes);
        });
        metrics.endStage('extracting_hierarchy');
      } else {
        this.logger.log(`Model ${modelId} — extracting_hierarchy already complete, skipping (resume).`);
      }

      // ── extracting_properties + extracting_quantities + extracting_materials
      // (combined into one pass over elements; see JobMetrics/repo comments
      // for why: one web-ifc read per element instead of three). ──────────
      const elementIdByGuid = new Map<string, string>();
      const propertiesStagesDone = stageDone('extracting_properties') && stageDone('extracting_quantities') && stageDone('extracting_materials');
      if (!propertiesStagesDone) {
        await reportProgress('extracting_properties');
        metrics.startStage('extracting_properties');

        // This one pass covers properties, quantities and materials, so it owns that whole stretch of the bar.
        const from = percentAtStage('extracting_properties');
        const to = percentAtStage('extracting_materials');
        const total = Math.max(1, walk.elementSkeletons.length);
        let lastBeat = Date.now();
        const beat = async (read: number) => {
          if (Date.now() - lastBeat < HEARTBEAT_MS) return;
          lastBeat = Date.now();
          await stopIfDeleting();
          const percent = from + Math.floor((Math.min(read, total) / total) * (to - from));
          // Its own connection, so the page sees it while the extraction transaction is still open. Never fails the import.
          await this.repo.updateProgress(companyId, modelId, 'extracting_properties', percent).catch(() => undefined);
          await job.progress(percent);
        };

        await this.repo.runStage(companyId, modelId, 'extracting_properties', async (sql) => {
          // Re-fetch spatial node ids fresh in case this stage is running
          // standalone on a resumed job where extracting_hierarchy was
          // already committed in a prior attempt.
          if (spatialNodeIdByGuid.size === 0) {
            const rows = await sql`SELECT id, ifc_guid FROM bim_spatial_nodes WHERE model_id = ${modelId} AND company_id = ${companyId}`;
            for (const r of rows) spatialNodeIdByGuid.set(r.ifcGuid as string, r.id as string);
          }

          for (let i = 0; i < walk.elementSkeletons.length; i += ELEMENT_BATCH_SIZE) {
            const batch = walk.elementSkeletons.slice(i, i + ELEMENT_BATCH_SIZE);
            const batchElements = [];
            const batchQuantities = [];
            const batchMaterials = [];
            const batchElementMaterials = [];

            for (const [n, skeleton] of batch.entries()) {
              await beat(i + n);
              try {
                const extracted = await this.parser.extractElement(api!, ifcModelId!, skeleton, walk.spatialNodeGuidByElement);
                batchElements.push(extracted.element);
                batchQuantities.push(...extracted.quantities);
                batchMaterials.push(...extracted.materials);
                batchElementMaterials.push(...extracted.elementMaterials);
              } catch (error) {
                metrics.recordSkippedElement(skeleton.guid, skeleton.ifcType, errorMessage(error), skippedElementWarning(skeleton.ifcType, skeleton.guid, error));
              }
            }

            const idByGuid = await this.repo.insertElementsBatch(sql, companyId, modelId, projectId, batchElements, spatialNodeIdByGuid);
            for (const [guid, id] of idByGuid) elementIdByGuid.set(guid, id);

            quantitiesCount += await this.repo.insertQuantitiesBatch(sql, companyId, batchQuantities, idByGuid);
            materialsCount += await this.repo.insertMaterialsAndLinks(sql, companyId, modelId, batchMaterials, batchElementMaterials, idByGuid);
            propertiesCount += batchElements.reduce((sum, el) => sum + Object.keys(el.properties ?? {}).length, 0);
            metrics.elementsProcessed += batchElements.length;
            await beat(i + batch.length);
          }
        });

        metrics.endStage('extracting_properties');
        await reportProgress('extracting_materials');
      } else {
        this.logger.log(`Model ${modelId} — property/quantity/material extraction already complete, skipping (resume).`);
      }

      // ── extracting_classifications ───────────────────────────────────
      if (!stageDone('extracting_classifications')) {
        metrics.startStage('extracting_classifications');
        await reportProgress('extracting_classifications');
        const classifications = await this.parser.getClassifications(api, ifcModelId, walk.guidByExpressId);
        await this.repo.runStage(companyId, modelId, 'extracting_classifications', async (sql) => {
          let idMap = elementIdByGuid;
          if (idMap.size === 0) {
            idMap = new Map();
            const rows = await sql`SELECT id, ifc_guid FROM bim_elements WHERE model_id = ${modelId} AND company_id = ${companyId}`;
            for (const r of rows) idMap.set(r.ifcGuid as string, r.id as string);
          }
          await sql`DELETE FROM bim_element_classifications WHERE company_id = ${companyId} AND element_id IN (SELECT id FROM bim_elements WHERE model_id = ${modelId})`;
          await this.repo.insertClassifications(sql, companyId, classifications, idMap);
        });
        metrics.endStage('extracting_classifications');
      }

      // ── extracting_relationships ──────────────────────────────────────
      if (!stageDone('extracting_relationships')) {
        metrics.startStage('extracting_relationships');
        await reportProgress('extracting_relationships');
        const voidsAndFills = await this.parser.getVoidsAndFills(api, ifcModelId);
        const allRelationships = [...walk.aggregatesRelationships, ...walk.containedInStructureRelationships, ...voidsAndFills];
        await this.repo.runStage(companyId, modelId, 'extracting_relationships', async (sql) => {
          await sql`DELETE FROM bim_element_relationships WHERE model_id = ${modelId} AND company_id = ${companyId}`;
          relationshipsCount = await this.repo.insertRelationships(sql, companyId, modelId, allRelationships);
        });
        metrics.endStage('extracting_relationships');
      }

      // ── generating_fragments + uploading_fragments ───────────────────
      let fragmentsGenerated = false;
      if (!stageDone('generating_fragments') || !stageDone('uploading_fragments')) {
        metrics.startStage('generating_fragments');
        await reportProgress('generating_fragments');
        const alive = setInterval(() => {
          void this.repo.updateProgress(companyId, modelId, 'generating_fragments', percentAtStage('generating_fragments')).catch(() => undefined);
        }, HEARTBEAT_MS * 5);
        try {
          const fragBytes = await this.fragments.generate(bytes).finally(() => clearInterval(alive));
          const fragmentsDigest = digest(fragBytes);
          fragmentsSizeBytes = fragmentsDigest.sizeBytes;
          fragmentsSha256 = fragmentsDigest.sha256;
          metrics.endStage('generating_fragments');

          metrics.startStage('uploading_fragments');
          await reportProgress('uploading_fragments');
          fragmentsStorageKey = this.storage.generateFragmentsKey(companyId, projectId, modelId);
          await this.storage.upload(fragmentsStorageKey, fragBytes, 'application/octet-stream');
          fragmentsGenerated = true;
          metrics.endStage('uploading_fragments');
        } catch (error) {
          // Fragments are a viewer convenience, not the source of truth;
          // a failure here is recorded as a warning, not a job failure,
          // since the model's hierarchy/properties/quantities are already
          // safely persisted by this point.
          metrics.warnings.push(noViewWarning(error, currentStage));
          this.logger.warn(`Model ${modelId} — Fragments step failed at ${currentStage}, continuing without it: ${errorMessage(error)}`, error instanceof Error ? error.stack : undefined);
        }
      }

      // ── finalizing ─────────────────────────────────────────────────
      await reportProgress('finalizing');
      metrics.startStage('finalizing');
      await this.repo.finalize(companyId, modelId, {
        status: 'ready',
        elementCount,
        elementsSkipped: metrics.elementsSkipped,
        durationMs: metrics.totalDurationMs,
        peakMemoryBytes: metrics.peakMemoryBytes,
        warnings: metrics.warnings,
        fragmentsStorageKey,
        sourceSha256,
        sourceSizeBytes,
        fragmentsSha256,
        fragmentsSizeBytes,
        generationNodeVersion: versions?.nodeVersion,
        generationFragmentsVersion: versions?.fragmentsVersion,
        generationWebIfcVersion: versions?.webIfcVersion,
        generationGitCommit: versions?.gitCommit,
      });

      const { report: successReportJson, text } = this.report.build({
        modelId,
        projectId,
        modelName: model.name,
        status: metrics.elementsSkipped > 0 ? 'PARTIAL' : 'SUCCESS',
        durationMs: metrics.totalDurationMs,
        peakMemoryBytes: metrics.peakMemoryBytes,
        elementsProcessed: metrics.elementsProcessed || elementCount,
        elementsSkipped: metrics.elementsSkipped,
        warnings: metrics.warnings,
        errors: [],
        spatialCounts,
        objectCounts,
        propertiesExtracted: propertiesCount,
        materialsExtracted: materialsCount,
        quantitiesExtracted: quantitiesCount,
        relationshipsExtracted: relationshipsCount,
        fragmentsGenerated,
        fragmentsSizeBytes,
      });
      await this.repo.saveReport(companyId, modelId, text, successReportJson as unknown as Record<string, unknown>, metrics.elementsSkipped > 0 ? 'PARTIAL' : 'SUCCESS');
      metrics.endStage('finalizing');
      metrics.logJobEnd(metrics.elementsSkipped > 0 ? 'PARTIAL' : 'SUCCESS');
      this.logger.log(`Model ${modelId} — IFC processing complete.\n${text}`);
    } catch (error) {
      // Any error counts once the model is gone: writing its elements then fails on the missing row.
      if (error instanceof StoppedForDelete || await this.repo.shouldStop(companyId, modelId).catch(() => false)) {
        await this.stopForDelete(companyId, modelId);
        return; // not a failure: Bull must not retry it
      }
      // The raw error goes to the log only; the model card, viewer and report get a readable message.
      this.logger.error(`Model ${modelId} — IFC processing failed at ${currentStage}: ${errorMessage(error)}`, error instanceof Error ? error.stack : undefined);
      const message = ifcUserMessage(error, currentStage, source);
      await this.repo.markFailed(companyId, modelId, message);
      metrics.logJobEnd('FAILED');
      const { report: failureReportJson, text } = this.report.build({
        modelId, projectId, modelName: model.name, status: 'FAILED',
        durationMs: metrics.totalDurationMs, peakMemoryBytes: metrics.peakMemoryBytes,
        elementsProcessed: metrics.elementsProcessed, elementsSkipped: metrics.elementsSkipped,
        warnings: metrics.warnings, errors: [message],
        spatialCounts, objectCounts, propertiesExtracted: propertiesCount,
        materialsExtracted: materialsCount, quantitiesExtracted: quantitiesCount,
        relationshipsExtracted: relationshipsCount, fragmentsGenerated: false,
      });
      await this.repo.saveReport(companyId, modelId, text, failureReportJson as unknown as Record<string, unknown>, 'FAILED').catch(() => undefined);
      throw error; // let Bull's attempts/backoff retry
    } finally {
      if (api && ifcModelId !== null) this.parser.closeModel(api, ifcModelId);
    }
  }
}
