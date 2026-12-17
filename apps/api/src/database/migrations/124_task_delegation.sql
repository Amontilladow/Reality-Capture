-- Task delegation (pilot round 1, item 4).
-- A task stays ONE row in user_tasks. user_id is the person who has to do it (the assignee, who sees it in To-Do);
-- assigned_by is the person who delegated it (NULL = the owner created it for themselves). The delegator sees the
-- same row in their own To-Do, so there is never a second copy. Additive and nullable: existing rows are untouched.
ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_user_tasks_assigned_by ON user_tasks(assigned_by) WHERE assigned_by IS NOT NULL;
