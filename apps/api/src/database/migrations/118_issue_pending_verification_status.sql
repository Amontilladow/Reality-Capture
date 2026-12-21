-- Issue workflow: the assignee submits the corrective action, the issue waits for the original creator to
-- verify it, then the creator marks it RESOLVED or REOPENS it. 'pending_verification' is the new waiting state.
-- Its own file on purpose: ALTER TYPE ... ADD VALUE cannot be used in the same transaction that adds it
-- (see 020_issue_status_enum_values.sql). Additive; existing rows are untouched.
ALTER TYPE issue_status_enum ADD VALUE IF NOT EXISTS 'pending_verification';
