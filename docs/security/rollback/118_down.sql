-- Rollback for migration 118 (Requests). Drops ONLY the tables 118 created; all request data in them is lost.
BEGIN;
DROP TABLE IF EXISTS request_events;
DROP TABLE IF EXISTS request_steps;
DROP TABLE IF EXISTS requests;
DROP TABLE IF EXISTS user_signatures;
DROP TABLE IF EXISTS employee_profiles;
DROP TABLE IF EXISTS request_project_roles;
DROP TABLE IF EXISTS request_role_holders;
DROP TABLE IF EXISTS request_types;
DELETE FROM _migrations WHERE filename = '118_requests_engine.sql';
COMMIT;
