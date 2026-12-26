-- BI Phase 4 / S1 (local). Reverses P01 to P03 and every reader registered through P02. psql only; run as the database owner.
-- It does NOT recreate the Phase 3 pinned views (re-run staging/sql/020 and 030 for that), and it leaves the role bi_owner and
-- the schema bi in place so that anything else in them is untouched.
SET ROLE bi_owner;
SELECT to_regclass('bi.reader_company') IS NOT NULL AS has_map \gset
\if :has_map
  SELECT coalesce(string_agg(role_name::text, ','), '') AS readers FROM bi.reader_company \gset
\else
  \set readers ''
\endif
-- Privileges on objects that bi_owner owns are removed as bi_owner.
SELECT format('REVOKE ALL ON ALL TABLES IN SCHEMA bi FROM %I', r) FROM unnest(string_to_array(:'readers', ',')) AS r WHERE r <> '' \gexec
SELECT format('REVOKE ALL ON FUNCTION bi.scope_company() FROM %I', r) FROM unnest(string_to_array(:'readers', ',')) AS r WHERE r <> '' AND to_regprocedure('bi.scope_company()') IS NOT NULL \gexec
SELECT format('REVOKE ALL ON SCHEMA bi FROM %I', r) FROM unnest(string_to_array(:'readers', ',')) AS r WHERE r <> '' \gexec
DROP VIEW IF EXISTS bi.drawing_register_status, bi.open_rfis_issues, bi.import_activity, bi.projects, bi.data_freshness;
DROP FUNCTION IF EXISTS bi.scope_company();
DROP FUNCTION IF EXISTS bi.session_company();
DROP TABLE IF EXISTS bi.reader_company;
RESET ROLE;
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), r) FROM unnest(string_to_array(:'readers', ',')) AS r WHERE r <> '' \gexec
SELECT format('DROP ROLE %I', r) FROM unnest(string_to_array(:'readers', ',')) AS r WHERE r <> '' \gexec
