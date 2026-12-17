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
-- row instead of piling up. A revoked row is kept (revoked_at) so a lost
-- phone that is still signed in cannot silently re-register itself.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mobile_push_devices (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id          UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id  VARCHAR(100) NOT NULL,
  platform         VARCHAR(10) NOT NULL CHECK (platform IN ('android', 'ios')),
  token            TEXT        NOT NULL,
  device_name      VARCHAR(255),
  app_version      VARCHAR(50),
  enabled          BOOLEAN     NOT NULL DEFAULT true,
  revoked_at       TIMESTAMPTZ,
  revoked_by       UUID REFERENCES users(id),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_success_at  TIMESTAMPTZ,
  last_error       VARCHAR(255),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, installation_id)
);

-- A token belongs to exactly one account at a time (shared phones).
CREATE UNIQUE INDEX IF NOT EXISTS uq_mobile_push_devices_token ON mobile_push_devices(token) WHERE revoked_at IS NULL;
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
