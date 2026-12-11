-- Rollback for migration 118 (issue status 'pending_verification').
-- PostgreSQL cannot drop a single value from an enum type, so the value itself stays; it is harmless when unused.
-- This script returns any issue waiting in that state to 'under_review' so nothing is stuck, then removes the record.
BEGIN;
UPDATE issues SET status = 'under_review' WHERE status = 'pending_verification';
DELETE FROM _migrations WHERE filename = '118_issue_pending_verification_status.sql';
COMMIT;
