-- BI Phase 4 / S1 (local). The five BI views for the multi-company design. Same columns as the Phase 3 views (so the four
-- dashboards are unaffected), but:
--   * no company id anywhere in this file: every view filters on (SELECT bi.scope_company()), the mapped company of the login;
--     the scalar subquery makes PostgreSQL evaluate the function once per query, not once per row;
--   * EVERY joined table carries its own company predicate, including site_drawing_revisions and drawing_release_records.
--     Both tables have a company_id column but no composite foreign key ties a row's company to its parent's, so a join by id
--     alone would trust data integrity. The predicates also join on the parent id (rv.drawing_id = d.id, r2.drawing_id = d.id);
--   * projects, rfis and issues are joined on project id AND company.
-- Run as the database owner after P01. Idempotent (drops and recreates; the column list is unchanged).
SET ROLE bi_owner;
DROP VIEW IF EXISTS bi.drawing_register_status, bi.open_rfis_issues, bi.import_activity, bi.projects, bi.data_freshness CASCADE;

CREATE VIEW bi.drawing_register_status WITH (security_barrier = true, security_invoker = false) AS
SELECT x.*,
  CASE
    WHEN NOT x.is_current THEN 'SUPERSEDED_OR_WITHDRAWN'
    WHEN x.engineering_release = 'RELEASED' THEN 'M4_RELEASED'
    WHEN x.consultant_approved THEN 'CONSULTANT_APPROVED_AWAITING_M4_RELEASE'
    WHEN x.consultant_status IN ('REJECTED', 'REVISE_RESUBMIT') THEN 'REJECTED_OR_RESUBMIT'
    WHEN x.consultant_status = 'UNDER_REVIEW' THEN 'UNDER_CONSULTANT_REVIEW'
    ELSE 'UNKNOWN'
  END AS lifecycle_stage
FROM (
  SELECT d.project_id, p.name AS project_name, p.code AS project_code, d.document_category,
    COALESCE(NULLIF(d.discipline, ''), 'UNSPECIFIED') AS discipline,
    d.drawing_number, d.drawing_title, rv.revision_number,
    COALESCE(rv.workflow_status, d.current_workflow_status)::text AS consultant_status,
    CASE COALESCE(rv.workflow_status, d.current_workflow_status)::text
      WHEN 'APPROVED' THEN 'CONSULTANT_APPROVED'
      WHEN 'APPROVED_FOR_CONSTRUCTION' THEN 'CONSULTANT_APPROVED'
      WHEN 'APPROVED_WITH_COMMENTS' THEN 'CONSULTANT_APPROVED_WITH_COMMENTS'
      WHEN 'REJECTED' THEN 'REJECTED'
      WHEN 'REVISE_RESUBMIT' THEN 'REVISE_RESUBMIT'
      WHEN 'UNDER_REVIEW' THEN 'UNDER_REVIEW'
      WHEN 'SUPERSEDED' THEN 'SUPERSEDED'
      WHEN 'WITHDRAWN' THEN 'WITHDRAWN'
      ELSE 'UNKNOWN' END AS consultant_group,
    (COALESCE(rv.workflow_status, d.current_workflow_status)::text IN ('APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION')) AS consultant_approved,
    (d.current_is_superseded OR COALESCE(rv.is_superseded, false)) AS is_superseded,
    (NOT (d.current_is_superseded OR COALESCE(rv.is_superseded, false))
      AND COALESCE(rv.workflow_status, d.current_workflow_status)::text NOT IN ('SUPERSEDED', 'WITHDRAWN')) AS is_current,
    rv.m4_release_status,
    CASE WHEN rv.m4_release_status = 'RELEASED' AND rr.released_at IS NOT NULL THEN 'RELEASED'
         WHEN rv.m4_release_status IS NULL THEN 'NOT_APPLICABLE'
         ELSE 'NOT_RELEASED' END AS engineering_release,
    rr.released_at AS m4_released_at,
    d.updated_at AS register_updated_at, now() AS reported_at, 1 AS drawing_count
  FROM site_drawings d
  JOIN projects p ON p.id = d.project_id AND p.company_id = (SELECT bi.scope_company())
  LEFT JOIN site_drawing_revisions rv ON rv.id = d.current_revision_id AND rv.drawing_id = d.id AND rv.company_id = (SELECT bi.scope_company())
  LEFT JOIN LATERAL (SELECT r2.released_at FROM drawing_release_records r2
                      WHERE r2.revision_id = d.current_revision_id AND r2.drawing_id = d.id
                        AND r2.company_id = (SELECT bi.scope_company()) AND r2.invalidated_at IS NULL
                      ORDER BY r2.released_at DESC LIMIT 1) rr ON true
  WHERE d.company_id = (SELECT bi.scope_company())
) x;

CREATE VIEW bi.open_rfis_issues WITH (security_barrier = true, security_invoker = false) AS
SELECT t.*,
  (t.priority IN ('critical', 'high')) AS is_critical_or_high,
  floor(extract(epoch FROM (now() - t.created_at)) / 86400)::int AS age_days,
  CASE WHEN now() - t.created_at < interval '7 days' THEN '0-7 days'
       WHEN now() - t.created_at < interval '30 days' THEN '8-30 days'
       WHEN now() - t.created_at < interval '90 days' THEN '31-90 days'
       ELSE 'over 90 days' END AS ageing_bucket,
  now() AS reported_at
FROM (
  SELECT 'RFI'::text AS item_type, r.id AS item_id, r.rfi_number AS reference, r.subject AS title, r.project_id, p.name AS project_name,
    r.priority::text AS priority, r.discipline::text AS discipline, r.due_date,
    (r.assigned_to IS NOT NULL) AS is_assigned,
    CASE WHEN r.assigned_to IS NOT NULL THEN 'ASSIGNED' ELSE 'UNASSIGNED' END AS assignment_status,
    NULL::text AS responsible_company, r.status::text AS status,
    (r.due_date IS NOT NULL AND r.due_date < now()) AS is_overdue, r.created_at
  FROM rfis r JOIN projects p ON p.id = r.project_id AND p.company_id = (SELECT bi.scope_company())
  WHERE r.company_id = (SELECT bi.scope_company()) AND r.status IN ('open', 'submitted', 'under_review', 'awaiting_clarification')
  UNION ALL
  SELECT 'ISSUE', i.id, i.issue_number, i.title, i.project_id, p.name, i.priority::text, i.discipline::text, i.deadline,
    (i.assigned_to IS NOT NULL),
    CASE WHEN i.assigned_to IS NOT NULL THEN 'ASSIGNED' ELSE 'UNASSIGNED' END,
    i.responsible_company, i.status::text,
    (i.deadline IS NOT NULL AND (CASE WHEN i.deadline = date_trunc('day', i.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                                      THEN i.deadline + interval '1 day' - interval '1 second' ELSE i.deadline END) < now()),
    i.created_at
  FROM issues i JOIN projects p ON p.id = i.project_id AND p.company_id = (SELECT bi.scope_company())
  WHERE i.company_id = (SELECT bi.scope_company()) AND i.status NOT IN ('resolved', 'closed', 'void')
) t;

CREATE VIEW bi.import_activity WITH (security_barrier = true, security_invoker = false) AS
SELECT b.id AS batch_id, b.project_id, p.name AS project_name, b.source_system::text AS source_system, b.document_category,
  b.status::text AS status,
  CASE b.status::text WHEN 'COMPLETED' THEN 'SUCCESS' WHEN 'PARTIAL' THEN 'PARTIAL' WHEN 'FAILED' THEN 'FAILED' ELSE 'IN_PROGRESS' END AS outcome_group,
  b.file_count, b.created_count, b.revision_count, b.skipped_count, b.error_count, b.conflict_count, b.unsupported_count,
  b.created_at, b.started_at, b.finished_at,
  (b.created_at AT TIME ZONE 'UTC')::date AS created_date,
  CASE WHEN b.started_at IS NOT NULL AND b.finished_at IS NOT NULL THEN extract(epoch FROM (b.finished_at - b.started_at))::int END AS processing_seconds,
  (b.error_message IS NOT NULL) AS has_error_message, now() AS reported_at
FROM site_drawing_import_batches b
JOIN projects p ON p.id = b.project_id AND p.company_id = (SELECT bi.scope_company())
WHERE b.company_id = (SELECT bi.scope_company());

CREATE VIEW bi.projects WITH (security_barrier = true, security_invoker = false) AS
SELECT p.id AS project_id, p.name AS project_name, p.code AS project_code, p.status AS project_status,
  (p.status = 'active') AS is_active,
  p.start_date, p.expected_end_date AS completion_date,
  p.phase::text AS project_phase,
  now() AS reported_at
FROM projects p
WHERE p.company_id = (SELECT bi.scope_company());

-- Freshness: "latest recorded change in M4OS" per source (the three update times) and the creation time of the newest import
-- batch (a batch has no update time here, so it is labelled as a creation time), plus the time this query ran.
CREATE VIEW bi.data_freshness WITH (security_barrier = true, security_invoker = false) AS
SELECT now() AS query_executed_at,
  (SELECT max(updated_at) FROM site_drawings WHERE company_id = (SELECT bi.scope_company())) AS latest_drawing_change,
  (SELECT max(updated_at) FROM rfis WHERE company_id = (SELECT bi.scope_company())) AS latest_rfi_change,
  (SELECT max(updated_at) FROM issues WHERE company_id = (SELECT bi.scope_company())) AS latest_issue_change,
  (SELECT max(created_at) FROM site_drawing_import_batches WHERE company_id = (SELECT bi.scope_company())) AS latest_import_batch;

-- Dropping a view removes its grants, so every registered reader is granted again here (P02 does the same for a new reader).
DO $g$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT role_name FROM bi.reader_company LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION bi.scope_company() TO %I', r.role_name);
    EXECUTE format('GRANT SELECT ON bi.drawing_register_status, bi.open_rfis_issues, bi.import_activity, bi.projects, bi.data_freshness TO %I', r.role_name);
  END LOOP;
END
$g$;
RESET ROLE;
