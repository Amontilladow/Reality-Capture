BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 127: native mobile push (Android FCM / iOS APNs) device registry.
--
-- One row per app installation a person has registered for phone push.
-- Deliberately NOT the workforce `devices` table: that one models desktop
-- activity-monitoring agents (windows/macos/linux/web) and is visible to the
-- workforce admin views. A phone's push token has no business there.
--
-- `token` is the native FCM registration token or APNs device token. It only
-- lets the server ask Google/Apple to wake that one install; it is not a
-- credential for the person's M4OS account. `installation_id` is a random id
-- the app generates once per install, so a refreshed token replaces the old
-- row instead of piling up.
--
-- Lifecycle (see docs/mobile-native-push.md):
--   * switching push off, or signing out, DELETES the row (nothing to keep);
--   * a phone removed by its own user from another device is kept as a revoked
--     row (revoked_by_admin = false): automatic registration is refused, but the
--     person can explicitly turn notifications on again for that phone;
--   * a phone revoked by a company admin is kept as a revoked row with
--     revoked_by_admin = true and its token_fingerprint: it cannot register again,
--     under any installation id or account of the company, until an admin
--     clicks Allow again. The token itself is blanked on revoke.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mobile_push_devices (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id          UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id  VARCHAR(100) NOT NULL,
  platform         VARCHAR(10) NOT NULL CHECK (platform IN ('android', 'ios')),
  token            TEXT        NOT NULL,
  -- SHA-256 of the token: lets an admin revocation keep blocking a phone after its token is blanked.
  token_fingerprint CHAR(64)   NOT NULL,
  device_name      VARCHAR(255),
  app_version      VARCHAR(50),
  enabled          BOOLEAN     NOT NULL DEFAULT true,
  revoked_at       TIMESTAMPTZ,
  revoked_by       UUID REFERENCES users(id),
  revoked_by_admin BOOLEAN     NOT NULL DEFAULT false,
  -- The last notification handed to this device: a retried or repeated delivery of the same notification is skipped.
  last_notification_id UUID,
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_success_at  TIMESTAMPTZ,
  last_error       VARCHAR(255),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, installation_id)
);

-- A token belongs to exactly one account at a time (shared phones).
CREATE UNIQUE INDEX IF NOT EXISTS uq_mobile_push_devices_token ON mobile_push_devices(token) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_mobile_push_devices_fingerprint_revoked ON mobile_push_devices(token_fingerprint) WHERE revoked_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mobile_push_devices_user ON mobile_push_devices(user_id);
CREATE INDEX IF NOT EXISTS idx_mobile_push_devices_company ON mobile_push_devices(company_id);

ALTER TABLE mobile_push_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON mobile_push_devices;
CREATE POLICY tenant_isolation ON mobile_push_devices USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END
);

DROP POLICY IF EXISTS system_bypass ON mobile_push_devices;
CREATE POLICY system_bypass ON mobile_push_devices
  USING (current_setting('app.system_bypass', true) = 'true');

ALTER TABLE mobile_push_devices FORCE ROW LEVEL SECURITY;

COMMIT;
