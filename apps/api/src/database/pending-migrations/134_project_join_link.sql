BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 134: a join link for each project.
--
-- Until now the only sign-up link was one company-wide code, so every project showed the identical link and
-- "replace" cancelled it for everyone. A person who signed up through it joined the company but never a project.
--
--   * projects.join_code: an optional code owned by ONE project. Replacing it affects that project only.
--   * users.requested_project_id: the project a person signed up for. It is only a request; the person is added
--     to the project when an administrator approves their account.
--
-- Additive only: two nullable columns and one partial unique index. No existing row is changed.
-- Rollback: DROP INDEX uq_projects_join_code; ALTER TABLE projects DROP COLUMN join_code;
--           ALTER TABLE users DROP COLUMN requested_project_id;
-- Until this migration is released the application keeps working and the project join link is simply not offered.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE projects ADD COLUMN IF NOT EXISTS join_code VARCHAR(16);
CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_join_code ON projects (join_code) WHERE join_code IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS requested_project_id UUID REFERENCES projects(id) ON DELETE SET NULL;

COMMIT;
