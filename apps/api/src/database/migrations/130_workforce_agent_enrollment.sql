BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 130: Workforce Agent enrollment (Windows installer + device token).
--
-- Until now the only thing that could record workforce activity or
-- screenshots was apps/agent, a developer-only Node script with no installer
-- that signed in with an employee's own email and password. Nobody could
-- install it, so no capture was ever recorded. The Windows Workforce Agent
-- (apps/workforce-agent) replaces it: a super admin creates a single-use
-- enrollment code for one employee, the agent exchanges it for a device
-- token, and every later call uses that token (only its SHA-256 is kept).
--
-- Additive only: two columns on devices, one on workforce_privacy_settings,
-- one new table.
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE devices ADD COLUMN IF NOT EXISTS token_hash CHAR(64);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS os_version VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_token_hash ON devices(token_hash) WHERE token_hash IS NOT NULL;

-- How often the agent takes a screenshot when screenshots are on.
ALTER TABLE workforce_privacy_settings
  ADD COLUMN IF NOT EXISTS screenshot_interval_minutes INTEGER NOT NULL DEFAULT 30
  CHECK (screenshot_interval_minutes BETWEEN 5 AND 240);

CREATE TABLE IF NOT EXISTS workforce_agent_enrollment_codes (
  id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id            UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- the employee the PC is enrolled for
  code_hash          CHAR(64)     NOT NULL UNIQUE,
  created_by         UUID         NOT NULL REFERENCES users(id),
  expires_at         TIMESTAMPTZ  NOT NULL,
  used_at            TIMESTAMPTZ,
  used_by_device_id  UUID REFERENCES devices(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wf_enroll_codes_company ON workforce_agent_enrollment_codes(company_id);

ALTER TABLE workforce_agent_enrollment_codes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON workforce_agent_enrollment_codes;
CREATE POLICY tenant_isolation ON workforce_agent_enrollment_codes
  USING (company_id = current_setting('app.current_company_id', true)::UUID);
DROP POLICY IF EXISTS system_bypass ON workforce_agent_enrollment_codes;
CREATE POLICY system_bypass ON workforce_agent_enrollment_codes
  USING (current_setting('app.system_bypass', true) = 'true');

INSERT INTO _migrations (filename) VALUES ('130_workforce_agent_enrollment.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
