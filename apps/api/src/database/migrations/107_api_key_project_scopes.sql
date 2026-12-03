-- ══════════════════════════════════════════════════════════════════════════
-- Migration 107: project-level scopes for Public API keys (security remediation, Phase 2)
--
-- Until now every API key could read every project of its company. Owner decision (3 Dec 2026):
-- no unrestricted company-wide access to project data; project-level operations need explicit
-- project scopes, enforced independently of company isolation and RLS.
--
-- api_keys.project_access:
--   'legacy_all' every key that exists when this migration runs (transitional; the application
--                logs its use and, once API_KEY_PROJECT_SCOPE_MODE=enforce, refuses it for
--                project-level operations until an admin assigns projects)
--   'scoped'     the key may only touch projects listed in api_key_projects
-- The column default is switched to 'scoped' AFTER the backfill, so any key created from now on
-- (including by older code that does not know this column) is scoped, with no projects.
--
-- Additive and reversible: see docs/security/rollback/107_down.sql. Old code ignores both the new
-- column and the new table. Does not depend on migration 106.
-- ══════════════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE api_keys
  ADD COLUMN IF NOT EXISTS project_access VARCHAR(20) NOT NULL DEFAULT 'legacy_all';

ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_project_access_check;
ALTER TABLE api_keys
  ADD CONSTRAINT api_keys_project_access_check CHECK (project_access IN ('legacy_all', 'scoped'));

-- Existing rows keep 'legacy_all' (filled by the ADD COLUMN default above); new rows are scoped.
ALTER TABLE api_keys ALTER COLUMN project_access SET DEFAULT 'scoped';

CREATE TABLE IF NOT EXISTS api_key_projects (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id  UUID NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (api_key_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_api_key_projects_key     ON api_key_projects(api_key_id);
CREATE INDEX IF NOT EXISTS idx_api_key_projects_project ON api_key_projects(project_id);

ALTER TABLE api_key_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_key_projects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON api_key_projects;
CREATE POLICY tenant_isolation ON api_key_projects
  USING (company_id = current_setting('app.current_company_id', true)::UUID)
  WITH CHECK (company_id = current_setting('app.current_company_id', true)::UUID);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON api_key_projects TO app_user;
  END IF;
END $$;

COMMIT;
