BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- CalDAV calendar provider (read-only). A CalDAV connection uses an app
-- password, not OAuth, so there is no refresh token and no token expiry.
-- Additive: one nullable JSONB column for the non-secret settings (calendar
-- URL, username), and token_expires_at relaxed to nullable. The password is
-- stored encrypted in the existing access_token_ciphertext/iv/auth_tag
-- columns (migration 077). Existing Google and Outlook rows are untouched.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE workforce_calendar_integrations
  ADD COLUMN IF NOT EXISTS provider_config JSONB,
  ALTER COLUMN token_expires_at DROP NOT NULL;

INSERT INTO _migrations (filename) VALUES ('109_caldav_calendar_provider.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
