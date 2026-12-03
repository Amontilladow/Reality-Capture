-- Executable verification of migration 108 against a throwaway PostgreSQL (never production).
-- Usage: createdb m4os108; psql -v ON_ERROR_STOP=1 -d m4os108 -f 108_rls_verification.sql
-- Stubs only the two parent tables the migration references, then applies the REAL migration file twice (idempotency),
-- exercises RLS as the unprivileged application role, and finally runs the rollback script.
\set ON_ERROR_STOP on
\set QUIET on
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE companies (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES companies(id));
CREATE TABLE _migrations (id SERIAL PRIMARY KEY, filename VARCHAR(255) NOT NULL UNIQUE, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
DO $$ BEGIN CREATE ROLE app_user LOGIN NOSUPERUSER NOBYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
INSERT INTO companies (id) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO users (id, company_id) VALUES ('a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

\ir ../../src/database/pending-migrations/108_engineering_library_and_private_vault.sql
\ir ../../src/database/pending-migrations/108_engineering_library_and_private_vault.sql

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT ON companies, users TO app_user;
\set QUIET off

-- helper: assert
CREATE OR REPLACE FUNCTION pg_temp.expect(label TEXT, ok BOOLEAN) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT ok THEN RAISE EXCEPTION 'FAIL: %', label; END IF; RAISE NOTICE 'PASS: %', label; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.expect(TEXT, BOOLEAN) TO PUBLIC;

SET ROLE app_user;
BEGIN;
  -- company A creates a library document
  SELECT set_config('app.current_company_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
  INSERT INTO library_documents (id, company_id, title, original_filename, mime_type, size_bytes, storage_key, uploaded_by)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Eurocode 2 concrete design', 'ec2.pdf', 'application/pdf', 10, 'aaaa/library/x.pdf', 'a0000000-0000-4000-8000-000000000001');
  SELECT pg_temp.expect('company A sees its own library document', (SELECT count(*) FROM library_documents) = 1);
  SELECT pg_temp.expect('full-text search vector is generated', (SELECT count(*) FROM library_documents WHERE search_vector @@ plainto_tsquery('english', 'concrete')) = 1);
  SELECT pg_temp.expect('tag index column defaults to empty array', (SELECT tags FROM library_documents) = '{}');

  -- cross-company: B sees nothing and cannot write into A
  SELECT set_config('app.current_company_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
  SELECT pg_temp.expect('company B cannot see company A library documents', (SELECT count(*) FROM library_documents) = 0);
  SAVEPOINT s1;
  DO $$ BEGIN
    INSERT INTO library_documents (company_id, title, original_filename, mime_type, size_bytes, storage_key)
      VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 't', 'f.pdf', 'application/pdf', 1, 'forged');
    RAISE EXCEPTION 'FAIL: cross-company insert was allowed';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS: company B cannot insert rows for company A'; END $$;
  ROLLBACK TO s1;
  -- empty tenant context returns nothing instead of erroring
  SELECT set_config('app.current_company_id', '', true);
  SELECT pg_temp.expect('empty tenant context sees no library rows', (SELECT count(*) FROM library_documents) = 0);
ROLLBACK;

-- Vault: invisible and unwritable without the platform-owner flag, whatever other flags are set.
BEGIN;
  SELECT set_config('app.current_company_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
  SELECT set_config('app.system_bypass', 'true', true);
  SAVEPOINT s2;
  DO $$ BEGIN
    INSERT INTO platform_vault_files (name, original_filename, size_bytes, storage_key) VALUES ('n', 'n.exe', 1, 'platform-vault/zzz');
    RAISE EXCEPTION 'FAIL: vault insert allowed without owner flag';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: tenant context + system_bypass cannot write the vault'; END $$;
  ROLLBACK TO s2;
  SELECT pg_temp.expect('tenant context + system_bypass see zero vault files', (SELECT count(*) FROM platform_vault_files) = 0);
  SELECT pg_temp.expect('tenant context + system_bypass see zero vault folders', (SELECT count(*) FROM platform_vault_folders) = 0);
  SELECT pg_temp.expect('tenant context + system_bypass see zero vault audit rows', (SELECT count(*) FROM platform_vault_audit) = 0);
ROLLBACK;

BEGIN;
  SELECT set_config('app.platform_owner', 'true', true);
  INSERT INTO platform_vault_folders (id, name) VALUES ('f0000000-0000-4000-8000-000000000001', 'GIS');
  INSERT INTO platform_vault_files (folder_id, name, original_filename, size_bytes, storage_key) VALUES ('f0000000-0000-4000-8000-000000000001', 'ArcGIS.exe', 'ArcGIS.exe', 123, 'platform-vault/one');
  SELECT pg_temp.expect('owner flag sees vault files', (SELECT count(*) FROM platform_vault_files) = 1);
  SAVEPOINT s3;
  DO $$ BEGIN
    INSERT INTO platform_vault_files (folder_id, name, original_filename, size_bytes, storage_key) VALUES ('f0000000-0000-4000-8000-000000000001', 'arcgis.EXE', 'x', 1, 'platform-vault/two');
    RAISE EXCEPTION 'FAIL: duplicate sibling name allowed';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS: sibling file names are unique case-insensitively'; END $$;
  ROLLBACK TO s3;
  SAVEPOINT s4;
  DO $$ BEGIN
    DELETE FROM platform_vault_folders WHERE id = 'f0000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL: non-empty folder deleted';
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'PASS: a folder holding files cannot be deleted (FK RESTRICT)'; END $$;
  ROLLBACK TO s4;
  INSERT INTO platform_vault_audit (user_email, action, resource_type) VALUES ('owner@example.test', 'vault.uploaded', 'file');
  SAVEPOINT s5;
  DO $$ BEGIN
    UPDATE platform_vault_audit SET action = 'tampered';
    RAISE EXCEPTION 'FAIL: audit row was updatable';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: vault audit trail is append-only for the application role (no UPDATE)'; END $$;
  ROLLBACK TO s5;
  SAVEPOINT s6;
  DO $$ BEGIN
    DELETE FROM platform_vault_audit;
    RAISE EXCEPTION 'FAIL: audit row was deletable';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: vault audit trail is append-only for the application role (no DELETE)'; END $$;
  ROLLBACK TO s6;
ROLLBACK;
RESET ROLE;

-- Rollback script removes exactly what 108 created.
\ir ../../../../docs/security/rollback/108_down.sql
SELECT pg_temp.expect('rollback removed every 108 table', (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND (table_name LIKE 'library\_%' OR table_name LIKE 'platform\_vault\_%')) = 0);
SELECT pg_temp.expect('rollback left pre-existing tables alone', (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('companies','users','_migrations')) = 3);
