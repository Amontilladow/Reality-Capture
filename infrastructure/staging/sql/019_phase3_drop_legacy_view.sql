-- Phase 3 (staging only). 020 (Phase 2, unchanged) creates bi.open_rfis_issues with assignee names, and 030 replaces it with
-- the name-free version. PostgreSQL cannot drop a column through CREATE OR REPLACE VIEW, so on a re-run 020 would fail against the
-- Phase 3 view. This step removes the old view first; 020 and 030 then rebuild it in order. The end state is always the 030 version.
DO $d$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_owner') AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'bi') THEN
    SET LOCAL ROLE bi_owner;
    DROP VIEW IF EXISTS bi.open_rfis_issues;
    RESET ROLE;
  END IF;
END
$d$;
