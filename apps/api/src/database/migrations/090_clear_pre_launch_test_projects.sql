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

-- A few links are not "delete with parent" (plain NO ACTION), and the order
-- Postgres fires the cascades in can trip them mid-delete (seen live:
-- bim_elements.project_id). Clear every such link first, then the cascade
-- from projects has nothing left to trip on:
--   messages.project_id, ai_usage_log.project_id, rfi_notice_letters.project_id,
--   bim_elements.project_id/level_id, qaqc_records.location_id,
--   site_drawings.current_revision_id, site_drawing_revisions.import_batch_id.
-- Project chat goes; AI usage history is kept but unlinked from the project.
DELETE FROM messages WHERE project_id IN (SELECT id FROM _test_projects_090);
UPDATE ai_usage_log SET project_id = NULL WHERE project_id IN (SELECT id FROM _test_projects_090);
DELETE FROM rfi_notice_letters WHERE project_id IN (SELECT id FROM _test_projects_090);
DELETE FROM qaqc_records WHERE project_id IN (SELECT id FROM _test_projects_090);
UPDATE site_drawings SET current_revision_id = NULL WHERE project_id IN (SELECT id FROM _test_projects_090);
UPDATE site_drawing_revisions SET import_batch_id = NULL WHERE project_id IN (SELECT id FROM _test_projects_090);
-- Pins/rooms must always sit on a level, drawing or BIM element
-- (locations_has_a_place_check), so they go before what they sit on.
DELETE FROM locations
 WHERE level_id   IN (SELECT l.id FROM levels l JOIN buildings b ON b.id = l.building_id
                       WHERE b.project_id IN (SELECT id FROM _test_projects_090))
    OR drawing_id IN (SELECT id FROM drawings     WHERE project_id IN (SELECT id FROM _test_projects_090))
    OR element_id IN (SELECT id FROM bim_elements WHERE project_id IN (SELECT id FROM _test_projects_090));
DELETE FROM bim_elements WHERE project_id IN (SELECT id FROM _test_projects_090);

-- Everything else hangs off the project and goes with it.
DELETE FROM projects WHERE id IN (SELECT id FROM _test_projects_090);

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
