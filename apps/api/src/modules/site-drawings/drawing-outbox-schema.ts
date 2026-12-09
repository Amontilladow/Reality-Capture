import { ServiceUnavailableException } from '@nestjs/common';
import type { Sql, TransactionSql } from 'postgres';

// The schema that migration 115 must have put in place before drawing changes can be recorded and announced.
// The transactional outbox is the ONLY supported notification path: there is no direct-notification fallback.
// When something here is missing the operation is refused with an actionable error (the whole transaction rolls
// back, nothing is stored) and the readiness endpoint reports the notification feature as not ready.
// The application NEVER applies migrations itself.

const TABLES = [
  'drawing_change_events', 'drawing_change_event_recipients', 'user_whatsapp_consent',
  'user_whatsapp_consent_log', 'site_drawing_revision_conflicts',
] as const;

const COLUMNS: Record<string, string[]> = {
  drawing_change_events: ['idempotency_key', 'status', 'attempts', 'batch_id', 'event_type', 'actor_label', 'processed_at'],
  drawing_change_event_recipients: ['event_id', 'user_id', 'in_app_status', 'whatsapp_status', 'notification_id', 'whatsapp_delivery_id', 'snapshot_at', 'resolved_at'],
  notifications: ['event_id', 'group_key'],
  notification_whatsapp_deliveries: ['dispatch_key', 'kind', 'event_count', 'message_title', 'message_body', 'permanent_failure', 'project_id', 'user_id'],
};

// Unique indexes the idempotency guarantees rely on, as sorted column lists.
const UNIQUE: Array<{ table: string; columns: string[]; why: string }> = [
  { table: 'drawing_change_events', columns: ['company_id', 'idempotency_key'], why: 'event idempotency' },
  { table: 'drawing_change_event_recipients', columns: ['event_id', 'user_id'], why: 'one recipient row per user per event' },
  { table: 'notifications', columns: ['event_id', 'user_id'], why: 'one in-app notification per user per event' },
  { table: 'notification_whatsapp_deliveries', columns: ['dispatch_key'], why: 'one WhatsApp summary per member per project per operation' },
];

export interface OutboxSchemaReport { ok: boolean; missing: string[] }

type Queryable = Sql | TransactionSql;

export async function inspectDrawingOutboxSchema(sql: Queryable): Promise<OutboxSchemaReport> {
  const q = sql as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<Array<Record<string, unknown>>>;
  const missing: string[] = [];

  const tables = await q`
    SELECT c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
    WHERE c.relkind = 'r' AND c.relname = ANY(${[...TABLES]})`;
  const present = new Map(tables.map((t) => [t.name as string, t]));
  for (const t of TABLES) {
    const row = present.get(t);
    if (!row) missing.push(`table ${t}`);
    else if (!row.rls || !row.forced) missing.push(`row-level security (enabled and forced) on ${t}`);
  }

  const colTables = Object.keys(COLUMNS);
  const cols = await q`
    SELECT table_name AS tbl, column_name AS col FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ANY(${colTables})`;
  const have = new Set(cols.map((c) => `${c.tbl}.${c.col}`));
  for (const [table, list] of Object.entries(COLUMNS)) {
    for (const col of list) if (!have.has(`${table}.${col}`)) missing.push(`column ${table}.${col}`);
  }

  const uniques = await q`
    SELECT c.relname AS tbl, array_agg(a.attname::text ORDER BY a.attname) AS cols
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indisunique AND c.relname = ANY(${UNIQUE.map((u) => u.table)})
    GROUP BY i.indexrelid, c.relname`;
  const haveUnique = new Set(uniques.map((u) => `${u.tbl}|${(u.cols as string[]).join(',')}`));
  for (const u of UNIQUE) {
    if (!haveUnique.has(`${u.table}|${[...u.columns].sort().join(',')}`)) missing.push(`unique index on ${u.table}(${u.columns.join(', ')}) for ${u.why}`);
  }

  // The event-type check must know the historical-revision event, or those inserts would be refused.
  if (present.has('drawing_change_events')) {
    const checks = await q`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = to_regclass('drawing_change_events') AND contype = 'c'`;
    if (!checks.some((c) => String(c.def).includes('historical_revision_added'))) missing.push('event_type check including historical_revision_added on drawing_change_events');
  }
  return { ok: missing.length === 0, missing };
}

export class DrawingOutboxSchemaMissingError extends ServiceUnavailableException {
  constructor(readonly missing: string[]) {
    super({
      code: 'DRAWING_OUTBOX_SCHEMA_MISSING',
      message:
        'The drawing change notification schema (migration 115) is missing or incomplete on this database, so this drawing change was NOT saved. ' +
        `Missing: ${missing.join('; ')}. An operator must apply migrations 114 and 115 (the application never runs migrations itself) and then repeat the operation.`,
      missing,
    });
  }
}

// SQLSTATEs a missing or half-applied migration 115 produces on the outbox statements.
const SCHEMA_ERROR_CODES = new Set(['42P01', '42703', '42704', '42P10', '23514']);
export function isSchemaErrorCode(err: unknown): boolean {
  return SCHEMA_ERROR_CODES.has((err as { code?: string } | null)?.code ?? '');
}

// Verified-OK cache (positive results only, 60 s): a drawing change inspects the schema before writing, so a
// half-applied migration 115 is refused even when the INSERT itself would happen to succeed. A failure is never
// cached. The cache is per process and is dropped by resetDrawingOutboxSchemaCacheForTests().
let verifiedAt = 0;
const VERIFIED_TTL_MS = 60_000;
export function resetDrawingOutboxSchemaCacheForTests(): void { verifiedAt = 0; }

export async function assertDrawingOutboxSchema(sql: Queryable): Promise<void> {
  if (Date.now() - verifiedAt < VERIFIED_TTL_MS) return;
  const report = await inspectDrawingOutboxSchema(sql);
  if (!report.ok) throw new DrawingOutboxSchemaMissingError(report.missing);
  verifiedAt = Date.now();
}
