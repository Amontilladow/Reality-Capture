-- Phase 3 (staging only). Additive to 020_bi_roles_and_views.sql, which is not changed.
--   A. bi.open_rfis_issues: personal assignee names removed, replaced by an assignment indicator.
--   B. bi.projects: new small read-only project dimension.
--   C. bi.data_freshness: separates query time from the latest source activity (refresh-timestamp rules).
-- Every view is owned by bi_owner, security_barrier = true, security_invoker = false and pinned to the pilot company id
-- read from THIS database (slug syn-m4-pilot).
DO $v3$
DECLARE pilot UUID; v TEXT;
BEGIN
  PERFORM set_config('app.system_bypass', 'true', true);
  SELECT id INTO pilot FROM companies WHERE slug = 'syn-m4-pilot';
  IF pilot IS NULL THEN RAISE EXCEPTION 'Phase 3 views: pilot company not found'; END IF;
  SET LOCAL ROLE bi_owner;

  -- A. The column list changes (a column is removed), so the view is dropped and recreated.
  DROP VIEW IF EXISTS bi.open_rfis_issues;
  v := $q$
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
      FROM rfis r JOIN projects p ON p.id = r.project_id AND p.company_id = '__PILOT__'
      WHERE r.company_id = '__PILOT__' AND r.status IN ('open', 'submitted', 'under_review', 'awaiting_clarification')
      UNION ALL
      SELECT 'ISSUE', i.id, i.issue_number, i.title, i.project_id, p.name, i.priority::text, i.discipline::text, i.deadline,
        (i.assigned_to IS NOT NULL),
        CASE WHEN i.assigned_to IS NOT NULL THEN 'ASSIGNED' ELSE 'UNASSIGNED' END,
        i.responsible_company, i.status::text,
        (i.deadline IS NOT NULL AND (CASE WHEN i.deadline = date_trunc('day', i.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                                          THEN i.deadline + interval '1 day' - interval '1 second' ELSE i.deadline END) < now()),
        i.created_at
      FROM issues i JOIN projects p ON p.id = i.project_id AND p.company_id = '__PILOT__'
      WHERE i.company_id = '__PILOT__' AND i.status NOT IN ('resolved', 'closed', 'void')
    ) t $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  -- B. Project dimension. No description, location, coordinates, cover image, settings, join code, creator or stakeholder
  --    names. No project manager: the schema has none (lead_designer is an outside party's name and is not exposed).
  v := $q$
    CREATE OR REPLACE VIEW bi.projects WITH (security_barrier = true, security_invoker = false) AS
    SELECT p.id AS project_id, p.name AS project_name, p.code AS project_code, p.status AS project_status,
      (p.status = 'active') AS is_active,
      p.start_date, p.expected_end_date AS completion_date,
      p.phase::text AS project_phase,
      now() AS reported_at
    FROM projects p
    WHERE p.company_id = '__PILOT__' $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  -- C. Freshness. query_executed_at is the moment the query ran; the other columns are the newest activity in the source.
  --    A cached dashboard shows the query_executed_at of the run that filled the cache, so an old result can never look live.
  v := $q$
    CREATE OR REPLACE VIEW bi.data_freshness WITH (security_barrier = true, security_invoker = false) AS
    SELECT now() AS query_executed_at,
      (SELECT max(updated_at) FROM site_drawings WHERE company_id = '__PILOT__') AS latest_drawing_change,
      (SELECT max(updated_at) FROM rfis WHERE company_id = '__PILOT__') AS latest_rfi_change,
      (SELECT max(updated_at) FROM issues WHERE company_id = '__PILOT__') AS latest_issue_change,
      (SELECT max(created_at) FROM site_drawing_import_batches WHERE company_id = '__PILOT__') AS latest_import_batch $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  GRANT SELECT ON bi.open_rfis_issues, bi.projects, bi.data_freshness TO bi_reader;
  RESET ROLE;
END
$v3$;

-- Least privilege: bi_owner no longer needs any column of users (assignee names are gone). 020 re-grants them on a re-run,
-- and this file removes them again, so the final state is always "no access to users".
REVOKE SELECT (id, company_id, first_name, last_name) ON users FROM bi_owner;
REVOKE SELECT ON users FROM bi_owner;
