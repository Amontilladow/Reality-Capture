-- BI Phase 4 / S1 (local). Registers ONE company reader login. Apply order on a clean database: P01, P03, P02 (P02 before P03 also works). psql only. Run as the database owner:
--   READER_PW='<generated>' psql -v ON_ERROR_STOP=1 -v reader=bi_reader_acme -v slug=<company slug> -v conn_limit=10 -f P02_register_reader.sql
-- The password is read from the environment (psql \getenv), never from the command line, and is never printed.
\getenv pw READER_PW
\if :{?reader} \else \echo 'missing -v reader=' \quit \endif
\if :{?slug} \else \echo 'missing -v slug=' \quit \endif
\if :{?conn_limit} \else \set conn_limit 10 \endif
BEGIN;
SELECT set_config('app.system_bypass', 'true', true);   -- the company lookup below reads a forced-RLS table, as 020 does
SELECT (count(*) = 1) AS slug_ok FROM companies WHERE slug = :'slug' \gset
\if :slug_ok \else \echo 'company slug not found or not unique' \quit \endif
SELECT id AS company_id FROM companies WHERE slug = :'slug' \gset
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT %s', :'reader', :'conn_limit')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'reader') \gexec
SELECT format('ALTER ROLE %I PASSWORD %L CONNECTION LIMIT %s', :'reader', :'pw', :'conn_limit') \gexec
SELECT format('ALTER ROLE %I SET statement_timeout = %L', :'reader', '15s') \gexec
SELECT format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', :'reader', '30s') \gexec
SELECT format('ALTER ROLE %I SET default_transaction_read_only = on', :'reader') \gexec
SELECT format('ALTER ROLE %I SET search_path = bi', :'reader') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), :'reader') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'reader') \gexec
-- Objects in schema bi belong to bi_owner, so the grants on them and the mapping row are made as bi_owner.
SET LOCAL ROLE bi_owner;
SELECT format('GRANT USAGE ON SCHEMA bi TO %I', :'reader') \gexec
SELECT format('GRANT EXECUTE ON FUNCTION bi.scope_company() TO %I', :'reader') \gexec
-- Views that do not exist yet are granted by P03, which grants every registered reader.
SELECT format('GRANT SELECT ON bi.%I TO %I', v, :'reader') FROM unnest(ARRAY['drawing_register_status','open_rfis_issues','import_activity','projects','data_freshness']) AS v
  WHERE to_regclass('bi.' || v) IS NOT NULL \gexec
-- One company per login. Re-registering a login with a different company is refused (the update only fires when equal).
INSERT INTO bi.reader_company (role_name, company_id) VALUES (:'reader', :'company_id')
  ON CONFLICT (role_name) DO UPDATE SET company_id = EXCLUDED.company_id WHERE bi.reader_company.company_id = EXCLUDED.company_id;
SELECT (company_id = :'company_id'::uuid) AS mapped_ok FROM bi.reader_company WHERE role_name = :'reader' \gset
RESET ROLE;
\if :mapped_ok \else \echo 'this login is already mapped to a different company' \quit \endif
COMMIT;
\echo registered reader :reader
