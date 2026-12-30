import type { TransactionSql } from 'postgres';
import type { EdarRegisterFilter, EdarReleaseStampDetails, EdarRowSummary, M4ReleaseStatus } from '@engineeringos/types';
import { EDAR_REGISTER_FILTER_STATUSES } from '@engineeringos/types';

// Read helpers shared by SiteDrawingsService (register, download gate) and EdarService. Plain functions over a tenant
// transaction, so neither service depends on the other.

// The reviewer is never chosen: it is whoever released the drawing, otherwise whoever last acted on it (or was named as cover by the
// Technical Manager or super admin). Derived on
// read, so releases made before the name was recorded automatically still show the person who made them.
export const REVIEWER_SQL = `coalesce(
  (SELECT rr.reviewer_id FROM drawing_release_records rr WHERE rr.cycle_id = c.id AND rr.invalidated_at IS NULL ORDER BY rr.released_at DESC LIMIT 1),
  CASE WHEN c.first_disposition_at IS NULL AND c.status IN ('PENDING_REVIEW', 'REVIEW_REQUIRED')
       AND NOT EXISTS (SELECT 1 FROM drawing_review_events ev WHERE ev.cycle_id = c.id AND ev.action = 'reviewer.assigned') THEN NULL ELSE c.responsible_reviewer_id END,
  c.first_disposition_by)`;

// The active M4 Engineering release of one revision (what the GREEN stamp prints), or null.
export async function loadActiveRelease(sql: TransactionSql, revisionId: string): Promise<(EdarReleaseStampDetails & { id: string }) | null> {
  const [r] = await sql<{ id: string; releaseRef: string; reviewerName: string; releasedAt: Date; revisionNumber: string }[]>`
    SELECT id, release_ref, reviewer_name, released_at, revision_number
    FROM drawing_release_records WHERE revision_id = ${revisionId} AND invalidated_at IS NULL`;
  return r ? { id: r.id, releaseRef: r.releaseRef, reviewerName: r.reviewerName, releasedAt: r.releasedAt, revisionNumber: r.revisionNumber } : null;
}

// Register columns for a page of current revisions: release status, pending comments, reviewer, submission, SLA.
export async function loadRowSummaries(sql: TransactionSql, projectId: string, revisionIds: string[]): Promise<Map<string, EdarRowSummary>> {
  const out = new Map<string, EdarRowSummary>();
  if (revisionIds.length === 0) return out;
  const rows = await sql<{
    revisionId: string; m4ReleaseStatus: M4ReleaseStatus | null; submittedAt: Date | null; slaDueAt: Date | null;
    firstDispositionAt: Date | null; reviewerName: string | null; pending: number; releaseRef: string | null;
  }[]>`
    SELECT r.id AS revision_id, r.m4_release_status, c.submitted_at, c.sla_due_at, c.first_disposition_at,
      NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '') AS reviewer_name,
      (SELECT count(*)::int FROM drawing_comment_applicability a
         WHERE a.revision_id = r.id AND a.status IN ('OPEN', 'ASSIGNED', 'PENDING_VERIFICATION')) AS pending,
      (SELECT rr.release_ref FROM drawing_release_records rr WHERE rr.revision_id = r.id AND rr.invalidated_at IS NULL) AS release_ref
    FROM site_drawing_revisions r
    LEFT JOIN LATERAL (
      SELECT * FROM drawing_review_cycles c WHERE c.revision_id = r.id ORDER BY (c.closed_at IS NULL) DESC, c.created_at DESC LIMIT 1
    ) c ON true
    LEFT JOIN users u ON u.id = ${sql.unsafe(REVIEWER_SQL)}
    WHERE r.project_id = ${projectId} AND r.id = ANY(${revisionIds}::uuid[])`;
  const now = Date.now();
  for (const r of rows) {
    const due = r.slaDueAt ? new Date(r.slaDueAt) : null;
    out.set(r.revisionId, {
      m4ReleaseStatus: r.m4ReleaseStatus,
      pendingCommentCount: Number(r.pending) || 0,
      responsibleReviewerName: r.reviewerName,
      submittedAt: r.submittedAt ? new Date(r.submittedAt).toISOString() : null,
      slaDueAt: due ? due.toISOString() : null,
      overdue: Boolean(due && !r.firstDispositionAt && r.m4ReleaseStatus !== 'RELEASED' && due.getTime() < now),
      releaseRef: r.releaseRef,
    });
  }
  return out;
}

// The current revisions of a project that match one register filter.
export async function revisionIdsForFilter(sql: TransactionSql, projectId: string, filter: EdarRegisterFilter): Promise<Set<string>> {
  const rows = filter === 'overdue'
    ? await sql<{ id: string }[]>`
        SELECT r.id FROM site_drawing_revisions r JOIN drawing_review_cycles c ON c.revision_id = r.id AND c.closed_at IS NULL
        WHERE r.project_id = ${projectId} AND c.sla_due_at < now() AND c.first_disposition_at IS NULL`
    : await sql<{ id: string }[]>`
        SELECT id FROM site_drawing_revisions WHERE project_id = ${projectId} AND m4_release_status = ANY(${EDAR_REGISTER_FILTER_STATUSES[filter]}::text[])`;
  return new Set(rows.map((r) => r.id));
}
