-- ══════════════════════════════════════════════════════════════════════════
-- STAGING ONLY. M4OS Business Intelligence reporting layer (phase 2 of the BI pilot).
--
-- Roles
--   bi_owner   NOLOGIN. Owns schema "bi" and the three views. SELECT on the approved source tables/columns only.
--   bi_reader  LOGIN (password set by the job from a Render-generated secret, never in this file). SELECT on the three
--              views only. Used by Superset later.
--   Neither role is superuser, has BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION, or is a member of any other role.
--
-- Tenant isolation (defence in depth, three independent layers)
--   1. Both roles are subject to the application's row-level security (tenant_isolation policy on every source table). The
--      reader supplies the pilot company id as a connection option; with no setting it sees zero rows.
--   2. Every view hard-codes the pilot company id, read from THIS database's companies table (slug 'syn-m4-pilot' on staging).
--   3. bi_reader has no privilege at all on any base table, so the only path to data is through the pinned views.
--   The application's own policies are NOT changed. Note: the existing "system_bypass" policy is controlled by a session
--   setting any role may set, so it cannot be relied on as a barrier; layers 2 and 3 are what hold if it is set.
--
-- Views are owned by bi_owner and run with the OWNER's privileges (security_invoker = false), which is what lets the reader
-- read them without any base-table privilege. security_barrier = true stops a user-supplied function from seeing rows
-- before the view's own filter has removed them.
-- ══════════════════════════════════════════════════════════════════════════
DO $bi$
DECLARE pilot UUID; n INT; db TEXT := current_database();
BEGIN
  -- The pilot company id is read from THIS database. companies uses forced RLS, so this owner-side setup sets the
  -- application's own bypass flag for this transaction only.
  PERFORM set_config('app.system_bypass', 'true', true);
  SELECT count(*) INTO n FROM companies WHERE slug = 'syn-m4-pilot';
  IF n <> 1 THEN RAISE EXCEPTION 'BI setup: expected exactly one company with slug syn-m4-pilot, found %', n; END IF;
  SELECT id INTO pilot FROM companies WHERE slug = 'syn-m4-pilot';

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_owner') THEN
    CREATE ROLE bi_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_reader') THEN
    CREATE ROLE bi_reader LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 5;
  END IF;
  ALTER ROLE bi_reader SET statement_timeout = '15s';
  ALTER ROLE bi_reader SET idle_in_transaction_session_timeout = '30s';
  ALTER ROLE bi_reader SET default_transaction_read_only = on;
  ALTER ROLE bi_reader SET search_path = bi;
  -- NOTE: a role-level default for app.current_company_id cannot be set here (PostgreSQL refuses ALTER ROLE ... SET for a custom
  -- setting without superuser rights, and the managed database owner is not a superuser). The reader's connection therefore sets
  -- it as a startup option instead (libpq: options=-c app.current_company_id=<id>). Without it the application's own policy
  -- returns zero rows, which is the safe default. It is a convenience, not a barrier: the pinned views are the barrier.
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM bi_reader, bi_owner', db);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO bi_reader', db);
  -- Temporary tables are an object-creation right every role holds through PUBLIC. Move it from PUBLIC to the roles that
  -- use it today (the application login and the database owner) so the reader cannot create even a session-local table.
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', db);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO app_user', db); END IF;
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO %I', db, current_user);
END
$bi$;

-- The database owner needs the right to act as bi_owner in order to create the schema and views as bi_owner.
GRANT bi_owner TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

CREATE SCHEMA IF NOT EXISTS bi AUTHORIZATION bi_owner;
SET ROLE bi_owner;   -- the schema's own owner grants on it
REVOKE ALL ON SCHEMA bi FROM PUBLIC;
GRANT USAGE ON SCHEMA bi TO bi_reader;
RESET ROLE;
GRANT USAGE ON SCHEMA public TO bi_owner;   -- lets bi_owner resolve table names; gives no table access by itself

-- Source access for bi_owner: SELECT only, on the approved tables, and on four columns of users (nothing else on users).
GRANT SELECT ON projects, site_drawings, site_drawing_revisions, drawing_release_records, rfis, issues, site_drawing_import_batches TO bi_owner;
GRANT SELECT (id, company_id, first_name, last_name) ON users TO bi_owner;

DO $views$
DECLARE pilot UUID; v TEXT;
BEGIN
  PERFORM set_config('app.system_bypass', 'true', true);
  SELECT id INTO pilot FROM companies WHERE slug = 'syn-m4-pilot';
  SET LOCAL ROLE bi_owner;   -- the views are created, and therefore owned, by bi_owner

  -- ── View 1: drawing register ───────────────────────────────────────────────────────────────────────────────────
  -- One row per register item (drawing), described by its CURRENT revision. Consultant approval and M4 engineering
  -- release are separate columns and are never merged: consultant_approved / consultant_group come from workflow_status
  -- (the consultant's review); engineering_release comes from m4_release_status, confirmed against an active row in
  -- drawing_release_records (migration 137 refuses RELEASED without one).
  v := $q$
    CREATE OR REPLACE VIEW bi.drawing_register_status WITH (security_barrier = true, security_invoker = false) AS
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
      JOIN projects p ON p.id = d.project_id AND p.company_id = '__PILOT__'
      LEFT JOIN site_drawing_revisions rv ON rv.id = d.current_revision_id
      LEFT JOIN LATERAL (SELECT released_at FROM drawing_release_records r2
                          WHERE r2.revision_id = d.current_revision_id AND r2.invalidated_at IS NULL
                          ORDER BY released_at DESC LIMIT 1) rr ON true
      WHERE d.company_id = '__PILOT__'
    ) x $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  -- ── View 2: open RFIs and open issues, one row per item, item_type tells them apart ─────────────────────────────
  -- Open RFI   = status in (open, submitted, under_review, awaiting_clarification): the application's RFI_OPEN_STATUSES.
  -- Open issue = status not in (resolved, closed, void): the application's own test. draft RFIs are not open.
  -- Overdue    = RFI due_date in the past; issue deadline in the past, a date-only deadline counting to the end of its day
  --              (the application's rule). RFI and issue counts must always be taken per item_type.
  v := $q$
    CREATE OR REPLACE VIEW bi.open_rfis_issues WITH (security_barrier = true, security_invoker = false) AS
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
        NULLIF(btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS assigned_to_name,
        NULL::text AS responsible_company, r.status::text AS status,
        (r.due_date IS NOT NULL AND r.due_date < now()) AS is_overdue, r.created_at
      FROM rfis r JOIN projects p ON p.id = r.project_id AND p.company_id = '__PILOT__'
      LEFT JOIN users u ON u.id = r.assigned_to
      WHERE r.company_id = '__PILOT__' AND r.status IN ('open', 'submitted', 'under_review', 'awaiting_clarification')
      UNION ALL
      SELECT 'ISSUE', i.id, i.issue_number, i.title, i.project_id, p.name, i.priority::text, i.discipline::text, i.deadline,
        NULLIF(btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), i.responsible_company, i.status::text,
        (i.deadline IS NOT NULL AND (CASE WHEN i.deadline = date_trunc('day', i.deadline AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                                          THEN i.deadline + interval '1 day' - interval '1 second' ELSE i.deadline END) < now()),
        i.created_at
      FROM issues i JOIN projects p ON p.id = i.project_id AND p.company_id = '__PILOT__'
      LEFT JOIN users u ON u.id = i.assigned_to
      WHERE i.company_id = '__PILOT__' AND i.status NOT IN ('resolved', 'closed', 'void')
    ) t $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  -- ── View 3: document import activity, every batch, every status ───────────────────────────────────────────────
  -- File names and error text are deliberately not exposed (may identify documents); has_error_message tells whether one exists.
  v := $q$
    CREATE OR REPLACE VIEW bi.import_activity WITH (security_barrier = true, security_invoker = false) AS
    SELECT b.id AS batch_id, b.project_id, p.name AS project_name, b.source_system::text AS source_system, b.document_category,
      b.status::text AS status,
      CASE b.status::text WHEN 'COMPLETED' THEN 'SUCCESS' WHEN 'PARTIAL' THEN 'PARTIAL' WHEN 'FAILED' THEN 'FAILED' ELSE 'IN_PROGRESS' END AS outcome_group,
      b.file_count, b.created_count, b.revision_count, b.skipped_count, b.error_count, b.conflict_count, b.unsupported_count,
      b.created_at, b.started_at, b.finished_at,
      (b.created_at AT TIME ZONE 'UTC')::date AS created_date,
      CASE WHEN b.started_at IS NOT NULL AND b.finished_at IS NOT NULL THEN extract(epoch FROM (b.finished_at - b.started_at))::int END AS processing_seconds,
      (b.error_message IS NOT NULL) AS has_error_message, now() AS reported_at
    FROM site_drawing_import_batches b
    JOIN projects p ON p.id = b.project_id AND p.company_id = '__PILOT__'
    WHERE b.company_id = '__PILOT__' $q$;
  EXECUTE replace(v, '__PILOT__', pilot::text);

  GRANT SELECT ON bi.drawing_register_status, bi.open_rfis_issues, bi.import_activity TO bi_reader;
  RESET ROLE;
END
$views$;
