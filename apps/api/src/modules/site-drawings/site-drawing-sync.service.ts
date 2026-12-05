import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { recordDrawingChange, snapshotDrawing } from './drawing-change-events';
import { resolveIncomingRevision } from './drawing-identity';
import { Cron } from '@nestjs/schedule';
import type { SiteDrawingSourceProvider, SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import type { DiscoveredDrawing } from './adapters/drawing-source-adapter.interface';
import { fallbackMapSourceStatus } from './site-drawing-workflow';
import { SiteDrawingsService } from './site-drawings.service';

// How each source reads in a notification title.
const SOURCE_LABELS: Partial<Record<SiteDrawingSourceProvider, string>> = {
  sharepoint: 'SharePoint', procore: 'Procore', aconex: 'Aconex', bim360: 'BIM 360',
};

export interface SiteDrawingSyncOutcome {
  status: 'SUCCESS' | 'FAILED';
  drawingsSeen: number;
  drawingsCreated: number;
  revisionsCreated: number;
  // A cross-source match (same drawing_number, different provider) left
  // un-promoted pending a human decision in the Review Queue -- migration
  // 087's own cross-source identity fix.
  conflictsCreated: number;
  errorMessage?: string;
}

// The server-side sync job (brief section 6: "server-side sync jobs that
// are idempotent, implement reasonable retry logic, and log failures").
// Walks every company with an active SharePoint connection, and every
// project mapped to a SharePoint site within it, pulling the adapter's own
// listDrawings() and reconciling it into the register.
//
// Idempotent: re-running against unchanged source data creates nothing new;
// reconcileDrawing() only inserts a drawing/revision when the source
// file or its revision number is new, and otherwise only
// refreshes metadata + last_verified_at. "Retry logic" here is the cron's
// own next tick, not a per-call backoff loop; a project whose sync
// failed this run is simply tried again next run, with the failure
// recorded (never silently dropped) in site_drawing_sync_log either way.
//
// NOT built in this pass: a distributed lock across multiple API
// instances. The in-process `running` guard below only prevents this ONE
// instance from starting an overlapping sweep; a multi-instance
// deployment could still run two sweeps concurrently. Flagged here rather
// than silently assumed safe.
@Injectable()
export class SiteDrawingSyncService {
  private readonly logger = new Logger(SiteDrawingSyncService.name);
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly adapters: SiteDrawingAdapterRegistry,
    private readonly siteDrawings: SiteDrawingsService,
  ) {}

  // Every 15 minutes: frequent enough that a new or changed drawing
  // shows up within one site visit's worth of waiting, not so frequent
  // that it hammers a customer's SharePoint tenant for a register that,
  // in practice, changes a handful of times a day.
  @Cron('*/15 * * * *')
  async handleCron(): Promise<void> {
    if (this.running) {
      this.logger.warn('Skipping this sync tick -- a previous sweep is still running.');
      return;
    }
    this.running = true;
    try {
      const result = await this.syncAllActiveConnections();
      if (result.projectsSynced > 0 || result.projectsFailed > 0) {
        this.logger.log(`Site drawing sync sweep: ${result.projectsSynced} project(s) synced, ${result.projectsFailed} failed.`);
      }
    } catch (err) {
      this.logger.error('Site drawing sync sweep failed unexpectedly', err as Error);
    } finally {
      this.running = false;
    }
  }

  // Scans across EVERY company: withSystemBypass is required here (same
  // reasoning as IssueWarningService/ScreenshotsService's own retention
  // crons): doc_integrations has a tenant_isolation RLS policy, and there
  // is no single company_id to scope a cron-triggered, cross-tenant sweep
  // to ahead of time.
  async syncAllActiveConnections(): Promise<{ projectsSynced: number; projectsFailed: number }> {
    const connections = await this.db.withSystemBypass(sql => sql<{ companyId: string; config: { projectSites?: Record<string, unknown> } }[]>`
      SELECT company_id, config FROM doc_integrations WHERE system = 'sharepoint' AND is_active = true
    `);

    let projectsSynced = 0;
    let projectsFailed = 0;
    for (const connection of connections) {
      const projectIds = Object.keys(connection.config.projectSites ?? {});
      for (const projectId of projectIds) {
        const outcome = await this.syncProject(connection.companyId, projectId, 'sharepoint').catch((err: unknown) => ({
          status: 'FAILED' as const, drawingsSeen: 0, drawingsCreated: 0, revisionsCreated: 0, conflictsCreated: 0,
          errorMessage: err instanceof Error ? err.message : 'Unknown sync error',
        }));
        if (outcome.status === 'SUCCESS') projectsSynced++; else projectsFailed++;
      }
    }
    return { projectsSynced, projectsFailed };
  }

  // One project's sync run, start to finish; always writes exactly one
  // site_drawing_sync_log row and updates doc_integrations' last-attempted/
  // last-successful facts, whether it succeeds or fails. Never throws past
  // this point without having first recorded the failure (section 6: "a
  // failed synchronization must never falsely report success," which cuts
  // both ways; a real failure must also never go unrecorded).
  async syncProject(companyId: string, projectId: string, provider: SiteDrawingSourceProvider): Promise<SiteDrawingSyncOutcome> {
    const adapter = this.adapters.resolve(provider);
    if (!adapter) throw new Error(`No adapter registered for provider '${provider}'.`);

    const startedAt = new Date();
    let drawingsSeen = 0;
    let drawingsCreated = 0;
    let revisionsCreated = 0;
    let conflictsCreated = 0;
    // The events of this sync run form one aggregation group: members get one summary, not one message per drawing.
    const batchId = randomUUID();

    try {
      const discovered = await adapter.listDrawings(companyId, projectId);
      drawingsSeen = discovered.length;
      const seenSourceFileIds: string[] = [];

      for (const d of discovered) {
        seenSourceFileIds.push(d.sourceFileId);
        const reconciled = await this.reconcileDrawing(companyId, projectId, provider, d, batchId);
        if (reconciled === 'created') drawingsCreated++;
        if (reconciled === 'revision_added') revisionsCreated++;
        if (reconciled === 'conflict') conflictsCreated++;
      }

      // Deletion detection (brief section 6): only reached after a FULLY
      // successful listDrawings() above, never on a partial/failed sweep;
      // an empty discovered[] from a empty library still runs
      // this (correctly withdraws everything), but a thrown error above
      // skips straight to the catch block below and never reaches here.
      await this.markMissingAsWithdrawn(companyId, projectId, provider, seenSourceFileIds, batchId);

      await this.writeSyncLog(companyId, projectId, provider, startedAt, 'SUCCESS', drawingsSeen, drawingsCreated, revisionsCreated, conflictsCreated, null);
      await this.touchConnectionSyncFacts(companyId, provider, true, null);
      // Committed: hand the run's change events to the worker. The sync-summary message below is only the
      // fallback for a database that has no outbox yet.
      if (!(await this.siteDrawings.afterDrawingChanges(companyId, batchId))) {
        await this.notifySyncResult(companyId, projectId, provider, drawingsCreated, revisionsCreated, conflictsCreated);
      }
      return { status: 'SUCCESS', drawingsSeen, drawingsCreated, revisionsCreated, conflictsCreated };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown sync error';
      await this.writeSyncLog(companyId, projectId, provider, startedAt, 'FAILED', drawingsSeen, drawingsCreated, revisionsCreated, conflictsCreated, errorMessage);
      await this.touchConnectionSyncFacts(companyId, provider, false, errorMessage);
      // Re-thrown so a caller that wants to know (the manual "sync now"
      // endpoint) sees the real failure; syncAllActiveConnections() above
      // is the only caller that deliberately swallows it, to keep sweeping
      // the rest of the connections after one project's failure.
      throw err;
    }
  }

  // One summary notification per sync that brought something new -- never
  // one per drawing: a single sync can pull in dozens of files, and a
  // notification each would flood every project member. A sync that found
  // nothing new stays silent (it runs every 15 minutes). Best-effort: a
  // failed notification must never mark a successful sync as failed.
  private async notifySyncResult(
    companyId: string, projectId: string, provider: SiteDrawingSourceProvider,
    drawingsCreated: number, revisionsCreated: number, conflictsCreated: number,
  ): Promise<void> {
    if (drawingsCreated + revisionsCreated + conflictsCreated === 0) return;
    const parts = [
      drawingsCreated > 0 ? `${drawingsCreated} new drawing${drawingsCreated === 1 ? '' : 's'}` : null,
      revisionsCreated > 0 ? `${revisionsCreated} new revision${revisionsCreated === 1 ? '' : 's'}` : null,
      conflictsCreated > 0 ? `${conflictsCreated} need${conflictsCreated === 1 ? 's' : ''} review` : null,
    ].filter(Boolean);
    try {
      await this.siteDrawings.notifyProjectMembers(companyId, projectId, undefined, {
        type: 'site_drawing_sync_completed',
        title: `Drawing sync from ${SOURCE_LABELS[provider] ?? provider}: ${parts.join(', ')}.`,
        resourceType: 'site_drawing_sync',
        resourceId: projectId,
        priority: conflictsCreated > 0 ? 'high' : 'normal',
      });
    } catch (err) {
      this.logger.warn(`Sync notification failed for project ${projectId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Creates a new drawing+revision when the source file is new, adds a new
  // (superseding) revision when its revision number has changed, or just
  // refreshes metadata/verification timestamp when nothing has. A fourth
  // outcome, added by migration 087's cross-source identity fix: a
  // drawing_number that already exists in this project from a DIFFERENT
  // provider is never silently registered a second time (confirmed against
  // production data: the same physical drawing, synced from both Procore
  // and SharePoint, was registering as two completely separate drawings,
  // neither lookup able to see the other's row). The incoming file's
  // revision is instead attached to the EXISTING drawing -- auto-promoted
  // only when the title also matches and the revision-order comparison is
  // unambiguous (the same bar SiteDrawingImportProcessor.reconcile() sets
  // for its own identical ambiguity), otherwise left CONFLICT for the
  // Review Queue (SiteDrawingImportService.confirmRevisionAsNew() /
  // splitRevisionAsNewDrawing() already drive that decision generically,
  // by revisionId, regardless of which pipeline created the pending
  // revision).
  private async reconcileDrawing(
    companyId: string, projectId: string, provider: SiteDrawingSourceProvider, d: DiscoveredDrawing, batchId: string,
  ): Promise<'created' | 'revision_added' | 'unchanged' | 'conflict'> {
    const adapter = this.adapters.resolve(provider);
    const workflowStatus: SiteDrawingWorkflowStatus = adapter?.mapStatus ? adapter.mapStatus(d.sourceStatusRaw) : fallbackMapSourceStatus(d.sourceStatusRaw);

    // Identity is project + normalised drawing number, never the provider or
    // the provider's file id: the central resolver decides create / new
    // revision / no-op / history / conflict for every source alike.
    const res = await this.db.withTenant(companyId, (sql) => resolveIncomingRevision(sql, {
      companyId, projectId, origin: 'sync', drawingNumber: d.drawingNumber, drawingTitle: d.drawingTitle,
      discipline: d.discipline ?? null, buildingOrZone: d.buildingOrZone ?? null, floorOrLevel: d.floorOrLevel ?? null,
      revisionNumber: d.revisionNumber, workflowStatus, sourceStatusRaw: d.sourceStatusRaw ?? null, issueDate: d.issueDate ?? null,
      sourceModifiedAt: d.sourceModifiedAt ?? null, sourceWebUrl: d.sourceWebUrl ?? null, fileSizeBytes: d.fileSizeBytes ?? null, contentHash: d.contentHash ?? null,
      sourceProvider: provider, sourceFileId: d.sourceFileId, extractionStatus: 'CONFIRMED',
      compareTitle: true, batchId,
    }));
    // Older history rows are kept but are not a "new revision" for the sync summary.
    return res.outcome === 'historical_added' ? 'unchanged' : res.outcome;
  }

  // "Deletion detection" (brief section 6): a drawing whose CURRENT
  // revision was last synced from this provider, and is no longer present
  // in a full, successful listing, is marked WITHDRAWN rather than
  // silently left showing as if still current. Scoped by the current
  // revision's own source_provider (migration 087), not site_drawings' --
  // a drawing another provider's revision is now driving must never be
  // withdrawn just because ITS original provider stopped reporting it;
  // that provider no longer gets a say in what's current. Never deleted
  // from the register either way (section 5: historical revisions stay
  // accessible).
  private async markMissingAsWithdrawn(companyId: string, projectId: string, provider: SiteDrawingSourceProvider, seenSourceFileIds: string[], batchId?: string): Promise<void> {
    await this.db.withTenant(companyId, async (sql) => {
      const stale = await sql<{ id: string; currentRevisionId: string | null }[]>`
        SELECT d.id, d.current_revision_id FROM site_drawings d
        JOIN site_drawing_revisions r ON r.id = d.current_revision_id
        WHERE d.project_id = ${projectId} AND r.source_provider = ${provider}
          AND d.current_workflow_status != 'WITHDRAWN'
          AND NOT (r.source_file_id = ANY(${seenSourceFileIds}))
      `;
      for (const row of stale) {
        const before = await snapshotDrawing(sql, row.id);
        if (row.currentRevisionId) {
          await sql`UPDATE site_drawing_revisions SET workflow_status = 'WITHDRAWN' WHERE id = ${row.currentRevisionId}`;
        }
        await sql`UPDATE site_drawings SET current_workflow_status = 'WITHDRAWN' WHERE id = ${row.id}`;
        await recordDrawingChange(sql, before, await snapshotDrawing(sql, row.id), { companyId, batchId: batchId ?? null, actorLabel: `${provider} sync` });
      }
    });
  }

  private async writeSyncLog(
    companyId: string, projectId: string, provider: SiteDrawingSourceProvider, startedAt: Date,
    status: 'SUCCESS' | 'FAILED', drawingsSeen: number, drawingsCreated: number, revisionsCreated: number, conflictsCreated: number, errorMessage: string | null,
  ): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO site_drawing_sync_log (
        company_id, project_id, source_provider, started_at, finished_at, status,
        drawings_seen, drawings_created, revisions_created, conflicts_created, error_message
      ) VALUES (
        ${companyId}, ${projectId}, ${provider}, ${startedAt.toISOString()}, now(), ${status},
        ${drawingsSeen}, ${drawingsCreated}, ${revisionsCreated}, ${conflictsCreated}, ${errorMessage}
      )
    `);
  }

  // last_synced_at tracks the last SUCCESSFUL run; last_attempted_sync_at
  // tracks every attempt, success or failure; the separation brief
  // section 6 calls for, finally wired up now that there's a real sync job
  // to drive it (migration 073 added the columns, this is their first
  // writer).
  private async touchConnectionSyncFacts(companyId: string, provider: SiteDrawingSourceProvider, success: boolean, errorMessage: string | null): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE doc_integrations SET
        last_attempted_sync_at = now(),
        last_synced_at = CASE WHEN ${success} THEN now() ELSE last_synced_at END,
        last_sync_error = ${errorMessage}
      WHERE company_id = ${companyId} AND system = ${provider}
    `);
  }
}
