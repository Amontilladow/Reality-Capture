BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 092: phone/browser push notifications (Web Push).
--
-- One row per device (browser) a person has switched notifications on for.
-- `endpoint` is the push-service URL the browser handed out for that device;
-- p256dh/auth are the browser's public keys the payload is encrypted to.
-- None of these are secrets that grant access to the person's account: they
-- only let the server deliver an encrypted message to that one browser.
-- A row is removed when the person switches notifications off on that
-- device, or automatically when the push service reports it gone (404/410).
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint      TEXT        NOT NULL,
  p256dh        TEXT        NOT NULL,
  auth          TEXT        NOT NULL,
  user_agent    VARCHAR(500),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at  TIMESTAMPTZ,
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON push_subscriptions;
CREATE POLICY tenant_isolation ON push_subscriptions USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END
);

DROP POLICY IF EXISTS system_bypass ON push_subscriptions;
CREATE POLICY system_bypass ON push_subscriptions
  USING (current_setting('app.system_bypass', true) = 'true');

ALTER TABLE push_subscriptions FORCE ROW LEVEL SECURITY;

COMMIT;
