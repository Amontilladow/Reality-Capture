-- ROLLBACK for migration 106 (company_registration_invites). NOT AUTHORISED TO RUN. Local reference only.
--
-- Prefer rolling FORWARD. The table is inert when unused: leaving it in place costs nothing, and
-- dropping it has two consequences that must be understood first:
--   1. Application code from release 2026-12-03 onward (invite-only POST /company/register) answers
--      HTTP 403 REGISTRATION_CLOSED on every registration attempt once the table is gone: the missing
--      table (Postgres 42P01) is treated as "no valid invitation". Verified on a disposable database.
--      Nothing else reads the table, so every other endpoint is unaffected.
--   2. Application code OLDER than Phase 1 (the current production code) has public, uninvited company
--      registration. Rolling the application back to it re-opens finding F-04: anyone can create a
--      tenant on the Enterprise plan with a super_admin account.
--
-- Safe order if a rollback is unavoidable: (a) decide what happens to registration while the table is
-- absent (leave the current code: registration stays closed to everyone, with 403), (b) export any unused
-- invitations the operator still needs, (c) run this file with the migrator credential.
--
-- Data lost: every invitation row (token hashes, invited emails, used/expired state).
BEGIN;
DROP TABLE IF EXISTS company_registration_invites;
DELETE FROM _migrations WHERE filename = '106_company_registration_invites.sql';
COMMIT;
