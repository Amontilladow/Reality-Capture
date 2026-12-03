/**
 * Pure classification logic for the READ-ONLY storage-reference audit
 * (apps/api/scripts/audit-storage-references.ts). No I/O here so it is unit-tested.
 *
 * The audit only reports; it never deletes, rewrites or re-keys anything. A finding is a lead to
 * investigate, not proof of abuse: objects created before `generateKey()` shaped keys may use an
 * older (legitimate) layout.
 */
export type AuditIssue =
  | 'MALFORMED_KEY'        // empty, leading slash, backslash, "..", NUL, or unexpected shape
  | 'FOREIGN_COMPANY'      // key does not start with the row's own company id: possible cross-tenant reference
  | 'WRONG_PROJECT'        // right company, but the project segment is not the row's project: cross-project reference
  | 'UNEXPECTED_LAYOUT'    // right company (and project) but not the 4-segment layout generateKey() produces
  | 'SHARED_KEY';          // the same key is referenced by more than one row

export interface AuditRow {
  table: string;
  column: string;
  rowId: string;
  companyId: string;
  /** Null for tables that are not project-scoped (e.g. workforce screenshots). */
  projectId: string | null;
  key: string | null;
}

export interface AuditFinding {
  issue: AuditIssue;
  table: string;
  column: string;
  rowId: string;
  companyId: string;
  projectId: string | null;
  key: string;
  detail?: string;
}

export function classifyKey(row: AuditRow): AuditIssue[] {
  const { key, companyId, projectId } = row;
  if (key === null || key === '') return []; // no reference
  if (key.startsWith('/') || key.includes('\\') || key.includes('\0') || key.split('/').some((p) => p === '..' || p === '.')) {
    return ['MALFORMED_KEY'];
  }
  if (!key.startsWith(`${companyId}/`)) return ['FOREIGN_COMPANY'];
  const parts = key.split('/');
  if (projectId) {
    if (parts.length === 4 && parts[2] !== projectId) return ['WRONG_PROJECT'];
    if (parts.length !== 4) return ['UNEXPECTED_LAYOUT'];
  }
  return [];
}

/** Full audit over every collected row: per-row classification plus keys shared across rows. */
export function auditRows(rows: AuditRow[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const byKey = new Map<string, AuditRow[]>();
  for (const r of rows) {
    if (!r.key) continue;
    for (const issue of classifyKey(r)) {
      findings.push({ issue, table: r.table, column: r.column, rowId: r.rowId, companyId: r.companyId, projectId: r.projectId, key: r.key });
    }
    const list = byKey.get(r.key) ?? [];
    list.push(r);
    byKey.set(r.key, list);
  }
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    // A derived object legitimately referenced twice in the same company+project is noted too, but
    // cross-company / cross-project sharing is the dangerous case; mark it in the detail.
    const companies = new Set(list.map((r) => r.companyId));
    const projects = new Set(list.map((r) => r.projectId));
    const cross = companies.size > 1 ? 'ACROSS COMPANIES' : projects.size > 1 ? 'ACROSS PROJECTS' : 'same company and project';
    for (const r of list) {
      findings.push({ issue: 'SHARED_KEY', table: r.table, column: r.column, rowId: r.rowId, companyId: r.companyId, projectId: r.projectId, key, detail: `${list.length} references, ${cross}` });
    }
  }
  return findings;
}

export function summarize(findings: AuditFinding[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f.issue] = (out[f.issue] ?? 0) + 1;
  return out;
}
