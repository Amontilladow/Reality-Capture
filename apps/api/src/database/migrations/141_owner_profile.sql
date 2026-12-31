-- 141: Platform Owner profile and the public "About the Developer" page (owner's spec, 27 Dec 2026).
--
-- HELD. This file lives in pending-migrations/ and 141 is above APPROVED_MIGRATION_CEILING, so the pre-deploy
-- runner never executes it. Releasing it is a reviewed change (see docs/platform-owner-profile.md).
--
-- Additive only: two new platform-level tables (no company_id). Nothing existing is changed, no user row is
-- touched and no account is elevated. The Platform Owner identity itself stays where it is today: server
-- configuration (PLATFORM_OWNER_EMAILS + PLATFORM_OWNER_COMPANY_IDS) verified against the users table on every
-- request (PlatformOwnerService). Nothing in this migration can make anyone the owner.
--
--   * owner_profile: exactly one row (id = 1). `draft` is what the owner edits; `published` is the snapshot the
--     public page shows (NULL = unpublished). Photo and CV are object-storage keys; the public page uses the
--     published_* keys only, so a replaced file is not public until the owner publishes again.
--   * owner_profile_audit: every owner action on the profile (save, upload, publish, unpublish).
--
-- Row-level security:
--   * platform_owner policy (ALL): true only when app.platform_owner = 'true', which the API sets solely inside
--     PlatformOwnerGuard-protected routes after verifying the caller (as the Private Vault, migration 108).
--   * public_read policy (SELECT on owner_profile only): true when app.system_bypass = 'true'. The public route
--     reads through withSystemBypass() and selects only the published columns. Tenant sessions see nothing.
--
-- Rollback: DROP TABLE owner_profile_audit, owner_profile;

BEGIN;

CREATE TABLE IF NOT EXISTS owner_profile (
  id                   SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  draft                JSONB        NOT NULL DEFAULT '{}'::jsonb,
  published            JSONB,
  photo_key            VARCHAR(200),
  cv_key               VARCHAR(200),
  cv_size_bytes        BIGINT,
  published_photo_key  VARCHAR(200),
  published_cv_key     VARCHAR(200),
  published_at         TIMESTAMPTZ,
  updated_by           UUID         REFERENCES users(id) ON DELETE SET NULL,
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CHECK (pg_column_size(draft) < 262144),
  CHECK (published IS NULL OR pg_column_size(published) < 262144)
);

CREATE TABLE IF NOT EXISTS owner_profile_audit (
  id           BIGSERIAL    PRIMARY KEY,
  user_id      UUID         REFERENCES users(id) ON DELETE SET NULL,
  user_email   VARCHAR(255),
  action       VARCHAR(60)  NOT NULL,
  metadata     JSONB,
  ip_address   INET,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_owner_profile_audit_time ON owner_profile_audit (created_at DESC);

ALTER TABLE owner_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_profile FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_owner ON owner_profile;
CREATE POLICY platform_owner ON owner_profile
  USING (current_setting('app.platform_owner', true) = 'true')
  WITH CHECK (current_setting('app.platform_owner', true) = 'true');
DROP POLICY IF EXISTS public_read ON owner_profile;
CREATE POLICY public_read ON owner_profile FOR SELECT
  USING (current_setting('app.system_bypass', true) = 'true');

ALTER TABLE owner_profile_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_profile_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_owner ON owner_profile_audit;
CREATE POLICY platform_owner ON owner_profile_audit
  USING (current_setting('app.platform_owner', true) = 'true')
  WITH CHECK (current_setting('app.platform_owner', true) = 'true');

-- The audit trail is append-only for the application role (as platform_vault_audit, migration 108).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON owner_profile, owner_profile_audit FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON owner_profile TO app_user;
    GRANT SELECT, INSERT ON owner_profile_audit TO app_user;
    GRANT USAGE, SELECT ON SEQUENCE owner_profile_audit_id_seq TO app_user;
  END IF;
  -- Where the legacy app_bypass_rls role exists (local and test databases; never created on Render, see 057), it
  -- received full rights through migration 052's default privileges, and app_user inherits them as a member.
  -- Take the delete rights back so the profile row and its audit trail stay undeletable for the application.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_bypass_rls') THEN
    REVOKE DELETE, TRUNCATE ON owner_profile, owner_profile_audit FROM app_bypass_rls;
    REVOKE UPDATE ON owner_profile_audit FROM app_bypass_rls;
  END IF;
END $$;

COMMIT;
