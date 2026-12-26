-- BI Phase 4 / S1 (LOCAL PREPARATION, not applied anywhere shared). Multi-company tenant selection.
-- Run as the database owner. Contains NO company id: the company of a login comes from bi.reader_company, which is filled by
-- P02_register_reader.sql from a company SLUG at provisioning time.
--
-- Design rules (from the Phase 4.0a review):
--   1. The company is derived from session_user (the authenticated login), never from a setting the client can change.
--   2. app.current_company_id remains an extra condition: if it does not equal the mapped company the views return no rows.
--   3. Functions are SECURITY DEFINER owned by bi_owner with a fixed search_path and are not executable by PUBLIC.
--      FINDING (local test): PostgreSQL checks EXECUTE on a function called inside a view against the CALLER, not the view
--      owner (only table privileges follow the view owner). So bi.scope_company() must be executable by each registered reader
--      (P02 and P03 grant it); bi.session_company() is called only from inside scope_company, as its owner, and stays
--      executable by bi_owner alone. A reader can therefore call scope_company(), which returns only its own mapped company
--      and only while its own connection option agrees: it reveals nothing the login does not already hold.
--   4. The mapping table is readable only by bi_owner.
DO $p1$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_owner') THEN
    CREATE ROLE bi_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  END IF;
END
$p1$;
GRANT bi_owner TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
CREATE SCHEMA IF NOT EXISTS bi AUTHORIZATION bi_owner;

-- Temporary tables are an object-creation right every role holds through PUBLIC (020 already moves it; repeated here so this
-- file is complete by itself and a restored or freshly created database is covered). The readers must not create even a
-- session-local table.
DO $t$
DECLARE db text := current_database();
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', db);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO app_user', db); END IF;
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO %I', db, current_user);
END
$t$;

-- Source access for bi_owner: SELECT only on the approved tables; nothing on users.
GRANT USAGE ON SCHEMA public TO bi_owner;
GRANT SELECT ON projects, site_drawings, site_drawing_revisions, drawing_release_records, rfis, issues, site_drawing_import_batches TO bi_owner;

SET ROLE bi_owner;
REVOKE ALL ON SCHEMA bi FROM PUBLIC;

CREATE TABLE IF NOT EXISTS bi.reader_company (
  role_name  name        PRIMARY KEY,
  company_id uuid        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON bi.reader_company FROM PUBLIC;

-- The company mapped to the authenticated login. NULL for any login that is not a registered reader (the owner, the
-- application login, a superuser): "no company" means no rows, never "all companies".
CREATE OR REPLACE FUNCTION bi.session_company() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $f$ SELECT company_id FROM bi.reader_company WHERE role_name = session_user::name $f$;

-- The company the views may use: the mapped company, but only while the connection option agrees with it.
-- Changing app.current_company_id can therefore remove rows, never select another company.
CREATE OR REPLACE FUNCTION bi.scope_company() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $f$
  SELECT CASE WHEN NULLIF(current_setting('app.current_company_id', true), '') = c::text THEN c END
  FROM (SELECT bi.session_company() AS c) s
$f$;

REVOKE ALL ON FUNCTION bi.session_company() FROM PUBLIC;
REVOKE ALL ON FUNCTION bi.scope_company() FROM PUBLIC;
RESET ROLE;
