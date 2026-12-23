BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 134: a join link for each project, and requests to join through it.
--
-- Until now the only sign-up link was one company-wide code, so every project showed the identical link.
--
--   * projects.join_code: an optional code owned by ONE project. Replacing it affects that project only.
--   * project_join_requests: an approved member of the company who opens the link asks to join; a person with
--     authority over the team approves (and sets the project role) or rejects. The link never creates an account.
--
-- Additive only: one nullable column, one partial unique index, one new table with row-level security like every
-- tenant table. No existing row is changed.
-- Rollback: DROP TABLE project_join_requests; DROP INDEX uq_projects_join_code; ALTER TABLE projects DROP COLUMN join_code;
-- Until this migration is released the application keeps working and the project join link is simply not offered.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE projects ADD COLUMN IF NOT EXISTS join_code VARCHAR(16);
CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_join_code ON projects (join_code) WHERE join_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_join_requests (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  decided_at  TIMESTAMPTZ,
  UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_join_requests_project ON project_join_requests (project_id, status);

ALTER TABLE project_join_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_join_requests;
CREATE POLICY tenant_isolation ON project_join_requests
  USING (company_id = current_setting('app.current_company_id', true)::UUID);

COMMIT;
