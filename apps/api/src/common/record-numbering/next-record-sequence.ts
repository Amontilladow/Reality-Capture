import type { TransactionSql } from 'postgres';

// The ONE allocator for the visible sequence at the end of a record's reference number (ISS, RFI, NCR/SOR/WIR/MIR,
// QA inspection, submittal, transmittal, snag). Each service keeps its own number FORMAT; only the sequence comes
// from here.
//
// next = highest sequence already stored in the scope + 1. The sequence is the trailing run of digits of the stored
// number ("P162-CSC-RFI-STR-0186" -> 186), so a hard-deleted record never makes the next create re-issue a number
// that still exists (counting rows did exactly that). Rows whose number has no trailing digits are ignored.
//
// Concurrency: a transaction-scoped advisory lock keyed on the scope serialises two creates in the same scope. It is
// held until the caller's transaction ends, so this MUST run inside the same transaction as the INSERT that stores
// the number (db.withTenant(companyId, async (sql) => { await nextRecordSequence(sql, ...); await sql`INSERT ...` })).
// The second create then waits, and its MAX (READ COMMITTED: a fresh snapshot per statement) sees the first's row.
//
// No unique constraint backs this: existing data may already hold duplicates from the old counting scheme.
export type RecordNumberScope =
  | { kind: 'issue'; companyId: string; projectId: string; discipline: string }
  | { kind: 'rfi'; companyId: string; projectId: string; discipline: string }
  | { kind: 'qaqc'; companyId: string; projectId: string; recordType: string }
  | { kind: 'qa_inspection'; companyId: string; projectId: string }
  | { kind: 'submittal'; companyId: string; projectId: string }
  | { kind: 'transmittal'; companyId: string; projectId: string }
  | { kind: 'snag'; companyId: string; projectId: string };

export function recordNumberLockKey(scope: RecordNumberScope): string {
  const sub = scope.kind === 'issue' || scope.kind === 'rfi' ? scope.discipline
    : scope.kind === 'qaqc' ? scope.recordType
      : '';
  return `record-number|${scope.kind}|${scope.companyId}|${scope.projectId}|${sub}`;
}

interface LastSeqRow { lastSeq: string | number | null }

// The scope filters are the ones each service counted in before, unchanged. Table and column names are fixed per
// kind (no SQL built from strings).
function selectLastSequence(sql: TransactionSql, scope: RecordNumberScope) {
  switch (scope.kind) {
    case 'issue':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(issue_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM issues WHERE project_id = ${scope.projectId} AND discipline = ${scope.discipline} AND company_id = ${scope.companyId}`;
    case 'rfi':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(rfi_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM rfis WHERE project_id = ${scope.projectId} AND discipline = ${scope.discipline}`;
    case 'qaqc':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(record_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM qaqc_records WHERE project_id = ${scope.projectId} AND record_type = ${scope.recordType}`;
    case 'qa_inspection':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(inspection_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM qa_inspections WHERE project_id = ${scope.projectId}`;
    case 'submittal':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(submittal_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM submittals WHERE project_id = ${scope.projectId}`;
    case 'transmittal':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(transmittal_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM transmittals WHERE project_id = ${scope.projectId}`;
    case 'snag':
      return sql<LastSeqRow[]>`
        SELECT COALESCE(MAX(substring(snag_number FROM '[0-9]+$')::numeric), 0) AS last_seq
        FROM snag_items WHERE project_id = ${scope.projectId}`;
  }
}

export async function nextRecordSequence(sql: TransactionSql, scope: RecordNumberScope): Promise<number> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${recordNumberLockKey(scope)}, 0))`;
  const [row] = await selectLastSequence(sql, scope);
  const last = Number(row?.lastSeq ?? 0);
  return (Number.isFinite(last) && last > 0 ? Math.floor(last) : 0) + 1;
}
