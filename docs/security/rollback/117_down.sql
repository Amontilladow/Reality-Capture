-- Rollback for migration 117 (task repeat rule, checklist steps, source link). Drops ONLY the columns 117 added;
-- the data in them (repeat settings, checklist steps, links) is lost. Tasks themselves are untouched.
BEGIN;
ALTER TABLE user_tasks DROP CONSTRAINT IF EXISTS user_tasks_repeat_check;
ALTER TABLE user_tasks DROP CONSTRAINT IF EXISTS user_tasks_steps_check;
ALTER TABLE user_tasks DROP CONSTRAINT IF EXISTS user_tasks_source_url_check;
ALTER TABLE user_tasks DROP COLUMN IF EXISTS repeat_rule;
ALTER TABLE user_tasks DROP COLUMN IF EXISTS steps;
ALTER TABLE user_tasks DROP COLUMN IF EXISTS source_url;
DELETE FROM _migrations WHERE filename = '117_task_repeat_steps_link.sql';
COMMIT;
