-- Site drawing review codes: Code B (Approved with comments) and Code C (Revise & resubmit) are new states.
-- Code A = APPROVED, Code UR = UNDER_REVIEW, Code D = REJECTED, and SUPERSEDED stays automatic (a newer
-- revision supersedes the older one); those existing values are unchanged.
-- Its own file on purpose: ALTER TYPE ... ADD VALUE cannot be used in the same transaction that adds it.
-- Additive only; existing rows are untouched.
ALTER TYPE site_drawing_workflow_status_enum ADD VALUE IF NOT EXISTS 'APPROVED_WITH_COMMENTS';
ALTER TYPE site_drawing_workflow_status_enum ADD VALUE IF NOT EXISTS 'REVISE_RESUBMIT';
