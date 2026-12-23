import { randomUUID } from 'node:crypto';
import { errorMessage } from '../../../common/exceptions/error-message';
import { BadRequestException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import type { SiteDrawingBulkStatusDrawingResult, SiteDrawingBulkStatusMode, SiteDrawingBulkStatusResult, SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { DatabaseService } from '../../../database/database.service';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingPackagesService } from '../packages/site-drawing-packages.service';
import { recordDrawingChange, snapshotDrawing } from '../drawing-change-events';
import { evaluateBulkCandidate, type BulkCandidate } from './bulk-status-rules';
import { BULK_STATUS_MAX_DRAWINGS } from './bulk-status.dto';

export interface SafeBulkStatusInput {
  drawingIds?: string[]; packageKeys?: string[]; workflowStatus: SiteDrawingWorkflowStatus; mode?: SiteDrawingBulkStatusMode; reason?: string;
}

// Safe bulk status change. Differences from the older bulk-workflow-status route (which stays as it was):
//  1. ATOMIC: validation, every status write, every change event and every audit row happen in ONE transaction.
//     Any failure rolls the whole operation back; there is no half-updated package.
//  2. VALIDATED PER DRAWING (bulk-status-rules.ts): ineligible drawings are never changed and each is reported
//     with a code and a plain reason. Permissions and the status model are not bypassed: the controller requires
//     the same 'approve' right as a single change and only the CURRENT revision's status is written.
//  3. AUDITED PER DRAWING: a drawing_change_events row (existing outbox, grouped by this operation) and an
//     audit_log row per drawing, plus one operation-level audit_log row.
@Injectable()
export class SafeBulkStatusService {
  private readonly log = new Logger(SafeBulkStatusService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly drawings: SiteDrawingsService,
    private readonly packages: SiteDrawingPackagesService,
  ) {}

  async run(companyId: string, projectId: string, userId: string, input: SafeBulkStatusInput, dryRun: boolean): Promise<SiteDrawingBulkStatusResult> {
    const [project] = await this.db.withTenant(companyId, (sql) => sql`SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`);
    if (!project) throw new NotFoundException(`Project ${projectId} not found.`);

    const fromPackages = input.packageKeys?.length ? await this.packages.drawingIdsForPackages(companyId, projectId, input.packageKeys) : [];
    const ids = [...new Set([...(input.drawingIds ?? []), ...fromPackages])];
    if (ids.length === 0) throw new BadRequestException('Select at least one drawing or package.');
    if (ids.length > BULK_STATUS_MAX_DRAWINGS) {
      throw new BadRequestException(`A bulk status change is limited to ${BULK_STATUS_MAX_DRAWINGS} drawings at a time (${ids.length} selected). Select fewer packages or drawings.`);
    }

    const target = input.workflowStatus;
    const mode: SiteDrawingBulkStatusMode = input.mode ?? 'ALL_OR_NOTHING';
    const operationId = randomUUID();

    let result: SiteDrawingBulkStatusResult;
    try {
      result = await this.db.withTenant(companyId, async (sql) => {
        const rows = await sql<BulkCandidate[]>`
          SELECT d.id AS drawing_id, d.drawing_number, d.drawing_title, d.current_revision_id,
                 r.revision_number, COALESCE(r.is_superseded, false) AS revision_superseded,
                 r.extraction_status::text AS extraction_status,
                 COALESCE(r.workflow_status::text, d.current_workflow_status::text) AS current_status,
                 (SELECT count(*)::int FROM site_drawing_revision_conflicts c WHERE c.drawing_id = d.id AND c.status = 'OPEN') AS open_conflicts
          FROM site_drawings d LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
          WHERE d.project_id = ${projectId} AND d.id = ANY(${ids})
          ORDER BY d.drawing_number, d.id
          FOR UPDATE OF d`;
        const byId = new Map(rows.map((r) => [r.drawingId, r]));

        const results: SiteDrawingBulkStatusDrawingResult[] = [];
        const eligible: BulkCandidate[] = [];
        for (const id of [...rows.map((r) => r.drawingId), ...ids.filter((i) => !byId.has(i))]) {
          const c = byId.get(id);
          const v = evaluateBulkCandidate(c, target);
          const base = { drawingId: id, drawingNumber: c?.drawingNumber, drawingTitle: c?.drawingTitle, revision: c?.revisionNumber ?? undefined, fromStatus: c?.currentStatus };
          if (v.kind === 'eligible') { eligible.push(c!); results.push({ ...base, outcome: 'WOULD_UPDATE' }); }
          else if (v.kind === 'unchanged') results.push({ ...base, outcome: 'UNCHANGED', reason: 'Already has this status.' });
          else results.push({ ...base, outcome: 'EXCLUDED', code: v.code, reason: v.reason });
        }

        const excluded = results.filter((r) => r.outcome === 'EXCLUDED').length;
        const apply = !dryRun && eligible.length > 0 && (mode === 'ELIGIBLE_ONLY' || excluded === 0);

        if (apply) {
          for (const c of eligible) {
            const before = await snapshotDrawing(sql, c.drawingId);
            const [rev] = await sql`
              UPDATE site_drawing_revisions SET workflow_status = ${target}, updated_at = now()
              WHERE id = ${c.currentRevisionId!} AND drawing_id = ${c.drawingId} AND project_id = ${projectId} RETURNING id`;
            if (!rev) throw new Error(`Current revision of drawing ${c.drawingId} could not be updated.`);
            await sql`UPDATE site_drawings SET current_workflow_status = ${target} WHERE id = ${c.drawingId}`;
            await recordDrawingChange(sql, before, await snapshotDrawing(sql, c.drawingId), { companyId, actorUserId: userId, batchId: operationId });
            await sql`
              INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, resource_label, changes, metadata, source)
              VALUES (${companyId}, ${projectId}, ${userId}, 'site_drawing.bulk_status_changed', 'site_drawing', ${c.drawingId}, ${c.drawingNumber},
                      ${sql.json({ workflowStatus: { from: c.currentStatus, to: target }, revision: c.revisionNumber })},
                      ${sql.json({ operationId, mode, reason: input.reason ?? null })}, 'api')`;
          }
          await sql`
            INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, resource_label, changes, metadata, source)
            VALUES (${companyId}, ${projectId}, ${userId}, 'site_drawing.bulk_status_operation', 'site_drawing_bulk_status', ${operationId}, ${`Bulk status to ${target}`},
                    ${sql.json({ targetStatus: target, updated: eligible.length, excluded, unchanged: results.filter((r) => r.outcome === 'UNCHANGED').length })},
                    ${sql.json({ mode, packageKeys: input.packageKeys ?? [], requested: ids.length, reason: input.reason ?? null })}, 'api')`;
          const done = new Set(eligible.map((c) => c.drawingId));
          for (const r of results) if (done.has(r.drawingId)) r.outcome = 'UPDATED';
        }

        const count = (o: string) => results.filter((r) => r.outcome === o).length;
        return {
          operationId, targetStatus: target, mode, dryRun, applied: apply,
          counts: { requested: ids.length, updated: count('UPDATED'), wouldUpdate: count('WOULD_UPDATE'), unchanged: count('UNCHANGED'), excluded: count('EXCLUDED') },
          drawings: results,
        };
      });
    } catch (err) {
      this.log.error(`Bulk status operation ${operationId} rolled back: ${errorMessage(err)}`);
      if (err instanceof BadRequestException || err instanceof NotFoundException) throw err;
      throw new InternalServerErrorException('The bulk status change failed and was rolled back. No drawing was changed.');
    }

    // Everything is committed: now let the worker deliver this operation's events as one group.
    if (result.applied) await this.drawings.afterDrawingChanges(companyId, operationId);
    return result;
  }
}
