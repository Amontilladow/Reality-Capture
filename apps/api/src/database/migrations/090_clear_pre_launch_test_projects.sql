BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 090: one-time removal of the owner's pre-launch test data.
--
-- Owner's decision (30 Nov 2026): every project created before
-- 1 December 2026 was test data; remove it with everything inside it (RFIs,
-- drawings, site drawings, issues, snags, QA/QC, submittals, transmittals,
-- documents, captures, BIM, buildings/levels/rooms/pins, risks, progress
-- reports and shares, project chat, memberships). Companies, user accounts,
-- roles, company settings and the audit log are kept.
--
-- The cut-off date is what makes this safe to leave in the migration
-- history: on any database, any project created on or after 1 December 2026
-- is never touched, so a fresh environment (or a later re-run) loses
-- nothing real.
--
-- Files in object storage are not touched here; the rows that pointed at
-- them are gone, so they are unreachable but still stored.
-- ══════════════════════════════════════════════════════════════════════════

-- Every table enforces row-level security even for its owner (migration 052).
-- Lift that for this transaction only and restore it at the end; on any
-- failure the whole transaction, including this, rolls back.
CREATE TEMP TABLE _forced_rls_090 ON COMMIT DROP AS
  SELECT c.oid::regclass AS tbl
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tbl FROM _forced_rls_090 LOOP
    EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', r.tbl);
  END LOOP;
END $$;

CREATE TEMP TABLE _test_projects_090 ON COMMIT DROP AS
  SELECT id, company_id FROM projects WHERE created_at < '2026-12-01T00:00:00Z';

-- Project chat messages and AI usage rows point at projects without "delete
-- with project": remove the messages, keep AI usage history but unlink it.
DELETE FROM messages WHERE project_id IN (SELECT id FROM _test_projects_090);
UPDATE ai_usage_log SET project_id = NULL WHERE project_id IN (SELECT id FROM _test_projects_090);

-- Everything else hangs off the project and goes with it.
DELETE FROM projects WHERE id IN (SELECT id FROM _test_projects_090);

-- Pins and rooms link to a project only through a level, drawing or BIM
-- element; any location left with none of those belonged to a removed project.
DELETE FROM locations WHERE level_id IS NULL AND drawing_id IS NULL AND element_id IS NULL;

-- Storage usage was project files; reset it for companies left with no projects.
UPDATE companies c SET storage_used_bytes = 0
 WHERE c.id IN (SELECT company_id FROM _test_projects_090)
   AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.company_id = c.id);

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tbl FROM _forced_rls_090 LOOP
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', r.tbl);
  END LOOP;
END $$;

COMMIT;
