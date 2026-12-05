import type { TransactionSql } from 'postgres';

// ══════════════════════════════════════════════════════════════════════════
// Drawing change events: the producer side of the transactional outbox.
//
// An event describes an ACTUAL persisted change to what a project should work
// from: the drawing's current revision, the current revision's consultant
// workflow status, or its document classification. Events are derived from a
// before/after snapshot of the drawing inside the SAME transaction that made
// the change, never from "a service method was called". Consequences:
//   - an identical re-import, an idempotent sync or a retried job changes
//     nothing, so it records nothing (no false notifications);
//   - a rolled-back transaction takes its events with it (nothing leaks);
//   - one transition is one logical event, however many internal helpers ran.
// Delivery (in-app rows, WhatsApp) happens later in a worker, after commit.
//
// Tolerant of a database that has not received migration 110 yet: the insert
// runs in a SAVEPOINT, "undefined_table" is swallowed (the drawing write must
// never fail because the notification schema is missing) and the module
// remembers that the outbox is unavailable, so callers keep the previous
// direct-notification behaviour until the migration is released.
// ══════════════════════════════════════════════════════════════════════════

export type DrawingChangeEventType = 'drawing_created' | 'revision_changed' | 'workflow_status_changed' | 'classification_changed';

export interface DrawingSnapshot {
  drawingId: string;
  projectId: string;
  drawingNumber: string;
  drawingTitle: string;
  currentRevisionId: string | null;
  revisionNumber: string | null;
  workflowStatus: string | null;
  classification: string | null;
  sourceProvider: string | null;
}

export interface DrawingChangeContext {
  companyId: string;
  actorUserId?: string | null;
  // Who or what made the change when there is no signed-in user ("BIM 360 sync", "bulk import").
  actorLabel?: string | null;
  // Groups the events of one bulk operation (import batch, sync run, bulk status change) per project.
  batchId?: string | null;
}

export interface PlannedEvent {
  eventType: DrawingChangeEventType;
  fromRevision: string | null; toRevision: string | null;
  fromStatus: string | null; toStatus: string | null;
  fromClassification: string | null; toClassification: string | null;
  revisionId: string | null;
}

let outboxAvailable: boolean | null = null;
// false only after an insert proved the table is missing; null = not yet known.
export function isDrawingOutboxAvailable(): boolean | null { return outboxAvailable; }
export function resetDrawingOutboxAvailabilityForTests(): void { outboxAvailable = null; }

export async function snapshotDrawing(sql: TransactionSql, drawingId: string): Promise<DrawingSnapshot | null> {
  const [row] = await sql<DrawingSnapshot[]>`
    SELECT d.id AS drawing_id, d.project_id, d.drawing_number, d.drawing_title, d.current_revision_id,
           r.revision_number, COALESCE(r.workflow_status::text, d.current_workflow_status::text) AS workflow_status,
           r.document_classification::text AS classification, d.source_provider::text AS source_provider
    FROM site_drawings d
    LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
    WHERE d.id = ${drawingId}
  `;
  return row ?? null;
}

// Pure: what, if anything, changed between two snapshots. Exported for unit tests.
export function planEvents(before: DrawingSnapshot | null, after: DrawingSnapshot | null): PlannedEvent[] {
  if (!after) return [];
  const base = {
    toRevision: after.revisionNumber, toStatus: after.workflowStatus, toClassification: after.classification,
    revisionId: after.currentRevisionId,
  };
  if (!before) {
    return [{ eventType: 'drawing_created', fromRevision: null, fromStatus: null, fromClassification: null, ...base }];
  }
  // A different current revision is ONE event; the status/classification it arrives with is carried on it,
  // not announced a second time.
  if (before.currentRevisionId !== after.currentRevisionId) {
    return [{ eventType: 'revision_changed', fromRevision: before.revisionNumber, fromStatus: before.workflowStatus, fromClassification: before.classification, ...base }];
  }
  const events: PlannedEvent[] = [];
  if (before.workflowStatus !== after.workflowStatus) {
    events.push({ eventType: 'workflow_status_changed', fromRevision: before.revisionNumber, fromStatus: before.workflowStatus, fromClassification: before.classification, ...base });
  }
  if (before.classification !== after.classification) {
    events.push({ eventType: 'classification_changed', fromRevision: before.revisionNumber, fromStatus: before.workflowStatus, fromClassification: before.classification, ...base });
  }
  return events;
}

// Writes the events for the difference between `before` and `after` inside the caller's transaction.
export async function recordDrawingChange(
  sql: TransactionSql, before: DrawingSnapshot | null, after: DrawingSnapshot | null, ctx: DrawingChangeContext,
): Promise<number> {
  // Learn once per process whether the outbox exists, even for an unchanged result, so callers never fall
  // back to the legacy direct notification (which fired on every call) on a database that has the outbox.
  if (outboxAvailable === null) {
    const [probe] = await sql<{ ok: boolean }[]>`SELECT to_regclass('drawing_change_events') IS NOT NULL AS ok`;
    outboxAvailable = Boolean(probe?.ok);
  }
  const events = planEvents(before, after);
  if (events.length === 0 || !after || outboxAvailable === false) return 0;
  let written = 0;
  try {
    await sql.savepoint(async (sp) => {
      for (const e of events) {
        const rows = await sp`
          INSERT INTO drawing_change_events (
            company_id, project_id, drawing_id, batch_id, event_type, drawing_number, drawing_title, revision_id,
            from_revision, to_revision, from_status, to_status, from_classification, to_classification,
            source_provider, actor_user_id, actor_label, idempotency_key
          ) VALUES (
            ${ctx.companyId}, ${after.projectId}, ${after.drawingId}, ${ctx.batchId ?? null}, ${e.eventType}, ${after.drawingNumber}, ${after.drawingTitle}, ${e.revisionId},
            ${e.fromRevision}, ${e.toRevision}, ${e.fromStatus}, ${e.toStatus}, ${e.fromClassification}, ${e.toClassification},
            ${after.sourceProvider}, ${ctx.actorUserId ?? null}, ${ctx.actorLabel ?? null},
            ${`${after.drawingId}|${e.eventType}|`}::text || txid_current()::text
          ) ON CONFLICT (company_id, idempotency_key) DO NOTHING
          RETURNING id
        `;
        written += rows.length;
      }
    });
    outboxAvailable = true;
  } catch (err) {
    if ((err as { code?: string })?.code === '42P01') {
      outboxAvailable = false;
      return 0;
    }
    throw err;
  }
  return written;
}
