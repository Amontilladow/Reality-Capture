BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 091: one-time removal of every pre-launch company and account.
--
-- Owner's decision (30 Nov 2026): clear all test companies and users (with
-- everything they own) so the real company can be registered fresh through
-- the new "Register your company" page. Subscription plan definitions and
-- the migration history are kept.
--
-- Guard: runs only if every company on this database was created before
-- 1 December 2026. If any company exists from that date on, it does nothing
-- at all, so it can never wipe real data on a later or fresh environment.
--
-- TRUNCATE is not subject to row-level security, but the guard's SELECT is
-- (companies forces RLS even for its owner, migration 052), so that one
-- table's RLS is lifted for this transaction only and restored below.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE companies NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM companies WHERE created_at >= '2026-12-01T00:00:00Z') THEN
    RAISE NOTICE '091: a company created on/after 2026-12-01 exists; nothing removed.';
  ELSE
    -- CASCADE empties every table that references companies (users,
    -- subscriptions, usage, projects and everything under them, ...).
    TRUNCATE companies CASCADE;
    -- No foreign key to companies, so not covered by the cascade.
    TRUNCATE audit_log;
  END IF;
END $$;

ALTER TABLE companies FORCE ROW LEVEL SECURITY;

COMMIT;
