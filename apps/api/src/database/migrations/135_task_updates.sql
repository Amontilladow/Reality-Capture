BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 135: answers and status updates on a delegated task.
--
-- A task stays ONE row in user_tasks (migration 124). The person it was given to no longer edits the task itself;
-- instead they post an update: their answer and, optionally, a new status. Each update is kept, so the person who
-- assigned the task (and the project's Technical Manager and Super Admin) see what was answered, by whom and when.
--
--   * user_tasks.status may also be 'blocked' (the assignee cannot go on until something is resolved).
--   * user_task_updates: one row per answer or status change, never edited or deleted by the application.
--
-- Additive only: one CHECK constraint re-created with one more value, one new table with row-level security like every
-- tenant table. No existing row is changed.
-- Rollback: DROP TABLE user_task_updates; UPDATE user_tasks SET status = 'in_progress' WHERE status = 'blocked';
--           then re-create user_tasks_status_check without 'blocked'.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE user_tasks DROP CONSTRAINT IF EXISTS user_tasks_status_check;
ALTER TABLE user_tasks ADD CONSTRAINT user_tasks_status_check CHECK (status IN ('todo', 'in_progress', 'blocked', 'done'));

CREATE TABLE IF NOT EXISTS user_task_updates (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_id      UUID        NOT NULL REFERENCES user_tasks(id) ON DELETE CASCADE,
  author_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
  status_from  VARCHAR(12) CHECK (status_from IN ('todo', 'in_progress', 'blocked', 'done')),
  status_to    VARCHAR(12) CHECK (status_to IN ('todo', 'in_progress', 'blocked', 'done')),
  message      TEXT        CHECK (message IS NULL OR char_length(message) <= 4000),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_task_updates_content_check CHECK (status_to IS NOT NULL OR message IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_user_task_updates_task ON user_task_updates (task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_user_tasks_project ON user_tasks (project_id) WHERE project_id IS NOT NULL;

ALTER TABLE user_task_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_task_updates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_task_updates;
CREATE POLICY tenant_isolation ON user_task_updates USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
DROP POLICY IF EXISTS system_bypass ON user_task_updates;
CREATE POLICY system_bypass ON user_task_updates USING (current_setting('app.system_bypass', true) = 'true');

COMMIT;
