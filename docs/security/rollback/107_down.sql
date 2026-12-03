-- Manual rollback for migration 107 (NOT in the migrations directory, so the runner never applies it).
-- Run only with explicit owner approval. Old application code does not need this: it ignores the
-- new column and table, so a code rollback alone is enough in almost every case.
BEGIN;
DROP TABLE IF EXISTS api_key_projects;
ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_project_access_check;
ALTER TABLE api_keys DROP COLUMN IF EXISTS project_access;
DELETE FROM _migrations WHERE filename = '107_api_key_project_scopes.sql';
COMMIT;
