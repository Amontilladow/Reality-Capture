-- 140: public status page and demo requests for www.m4os.com (website upgrade, 26 Dec 2026).
--
-- Additive only: four new platform-level tables (no company_id), nothing existing is changed.
--
--   * status_checks: one row per component per probe (every 5 minutes, StatusProbeService). Feeds the live
--     component state and the 90-day uptime bars on /status. Rows older than 100 days are deleted by the probe.
--   * status_incidents + status_incident_updates: incidents and maintenance notices the Platform Owner posts.
--   * demo_requests: requests sent from the public /demo form. Stored here and announced to the Platform Owner
--     as an in-app notification. No email is sent.
--
-- Row-level security is on with ONLY the system-bypass policy (as 106 company_registration_invites), so tenant
-- sessions can neither read nor write these tables. The API reaches them through withSystemBypass(), from the
-- public status endpoint (read-only, nothing private in it), the throttled public demo form (insert only) and
-- routes guarded by PlatformOwnerGuard.
--
-- Rollback: DROP TABLE status_incident_updates, status_incidents, status_checks, demo_requests;

BEGIN;

CREATE TABLE IF NOT EXISTS status_checks (
  id          BIGSERIAL   PRIMARY KEY,
  component   VARCHAR(40) NOT NULL,
  ok          BOOLEAN     NOT NULL,
  latency_ms  INTEGER,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_status_checks_component_time ON status_checks (component, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_status_checks_time ON status_checks (checked_at);

CREATE TABLE IF NOT EXISTS status_incidents (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title        VARCHAR(200) NOT NULL,
  impact       VARCHAR(20) NOT NULL CHECK (impact IN ('minor', 'major', 'critical', 'maintenance')),
  status       VARCHAR(20) NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved', 'scheduled', 'in_progress', 'completed')),
  components   TEXT[]      NOT NULL DEFAULT '{}',
  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at  TIMESTAMPTZ,
  created_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_status_incidents_started ON status_incidents (started_at DESC);

CREATE TABLE IF NOT EXISTS status_incident_updates (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id  UUID        NOT NULL REFERENCES status_incidents(id) ON DELETE CASCADE,
  status       VARCHAR(20) NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved', 'scheduled', 'in_progress', 'completed')),
  message      TEXT        NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
  created_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_status_incident_updates_incident ON status_incident_updates (incident_id, created_at DESC);

CREATE TABLE IF NOT EXISTS demo_requests (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  name            VARCHAR(120) NOT NULL,
  email           VARCHAR(254) NOT NULL,
  company         VARCHAR(160) NOT NULL,
  job_title       VARCHAR(120),
  company_size    VARCHAR(20),
  country         VARCHAR(80),
  phone           VARCHAR(30),
  interests       TEXT[]       NOT NULL DEFAULT '{}',
  preferred_time  VARCHAR(200),
  message         TEXT         CHECK (message IS NULL OR char_length(message) <= 4000),
  status          VARCHAR(20)  NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'scheduled', 'completed', 'closed')),
  owner_notes     TEXT         CHECK (owner_notes IS NULL OR char_length(owner_notes) <= 4000),
  handled_by      UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_demo_requests_created ON demo_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_demo_requests_status ON demo_requests (status, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['status_checks', 'status_incidents', 'status_incident_updates', 'demo_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format($p$CREATE POLICY system_bypass ON %I
      USING (current_setting('app.system_bypass', true) = 'true')
      WITH CHECK (current_setting('app.system_bypass', true) = 'true')$p$, t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

COMMIT;
