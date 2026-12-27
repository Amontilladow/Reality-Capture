import type { TransactionSql } from 'postgres';

/**
 * The one "overdue" rule for issues, as a postgres.js fragment over the `issues` table aliased `i`:
 * the deadline has passed and the issue is still open (not resolved, closed or void).
 *
 * A deadline is a day. Older issues stored the picked date as midnight UTC, which made an issue due
 * "today" overdue the moment it was raised (user test 19 Dec 2026), so a date-only (midnight UTC)
 * deadline counts as due at the end of that day. A NULL deadline is never overdue.
 *
 * Used by the Issues list filter, the dashboard counts, manual and automatic warnings and the progress
 * report, so a change to the rule happens here only. Wrapped in parentheses so it can sit anywhere a
 * boolean expression can.
 */
export function issueOverdue(sql: TransactionSql) {
  return sql`((CASE WHEN i.deadline = date_trunc('day', i.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN i.deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE i.deadline END) < NOW() AND i.status NOT IN ('resolved','closed','void'))`;
}
