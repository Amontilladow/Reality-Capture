import type { TransactionSql } from 'postgres';

// Small reads shared by the workspace services (open work, agenda, search):
// run inside the caller's withTenant transaction.

/** Projects where the caller is a 'subcontractor' member (they see only RFIs there). */
export async function subcontractorProjects(sql: TransactionSql, userId: string): Promise<string[]> {
  const rows = await sql`SELECT project_id FROM project_members WHERE user_id = ${userId} AND role = 'subcontractor'`;
  return rows.map((r) => r.projectId as string);
}

/** Project id -> name for the given ids (nulls and repeats ignored). */
export async function projectNames(sql: TransactionSql, companyId: string, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (unique.length === 0) return new Map<string, string>();
  const rows = await sql`SELECT id, name FROM projects WHERE company_id = ${companyId} AND id = ANY(${unique}::uuid[])`;
  return new Map(rows.map((r) => [r.id as string, r.name as string]));
}
