-- Manual rollback for migration 107 (NOT in the migrations directory, so the runner never applies it).
-- Run only with explicit owner approval. Old application code does not need this: it ignores the
-- new column and table, so a code rollback alone is enough in almost every case.
BEGIN;
-- IMPORTANT: scoped keys have no meaning to code that predates migration 107, which treats every key
-- as company-wide. Revoke them first so rolling back can never widen a key's reach. Re-issue keys
-- afterwards if they are still needed. Legacy keys (project_access = 'legacy_all') are untouched.
UPDATE api_keys SET revoked_at = COALESCE(revoked_at, NOW()) WHERE project_access = 'scoped';
DROP TABLE IF EXISTS api_key_projects;
-- restore the original (migration 056) api_keys policy
DROP POLICY IF EXISTS tenant_isolation ON api_keys;
CREATE POLICY tenant_isolation ON api_keys
  USING (company_id = current_setting('app.current_company_id', true)::UUID);
ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_project_access_check;
ALTER TABLE api_keys DROP COLUMN IF EXISTS project_access;
DELETE FROM _migrations WHERE filename = '107_api_key_project_scopes.sql';
COMMIT;
