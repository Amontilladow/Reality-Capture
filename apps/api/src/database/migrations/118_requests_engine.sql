BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 118: Requests (leave, IT service and any future request type).
--   request_types          the catalogue: each type has a form kind and an approval chain
--   request_role_holders   who holds a company-wide approval role (by email, so a person can be named before
--                          their account exists)
--   request_project_roles  per-project holders of an optional role (the Projects Director)
--   employee_profiles      HR-maintained employee details copied onto each request when it is submitted
--   requests               one submitted request, its form data, HR data and fulfilment data
--   request_steps          the approval chain of one request, one row per step
--   request_events         append-only audit trail
--   user_signatures        a user's saved signature image (storage key only; the image is in object storage)
-- Additive only: new tables, indexes and tenant policies; no existing table or row is touched.
-- Rollback: docs/security/rollback/118_down.sql.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS request_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  slug        VARCHAR(60)  NOT NULL,
  name        VARCHAR(120) NOT NULL,
  kind        VARCHAR(20)  NOT NULL CHECK (kind IN ('leave', 'it', 'generic')),
  form_code   VARCHAR(60),
  brand       VARCHAR(20)  NOT NULL DEFAULT 'm4' CHECK (brand IN ('m4', 'mfour')),
  fields      JSONB NOT NULL DEFAULT '[]'::jsonb,
  chain       JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, slug),
  CHECK (jsonb_typeof(fields) = 'array' AND jsonb_typeof(chain) = 'array')
);

CREATE TABLE IF NOT EXISTS request_role_holders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role_key    VARCHAR(40)  NOT NULL,
  email       VARCHAR(255) NOT NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_request_role_holders ON request_role_holders (company_id, role_key, lower(email));

CREATE TABLE IF NOT EXISTS request_project_roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role_key    VARCHAR(40) NOT NULL,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, role_key, user_id)
);

CREATE TABLE IF NOT EXISTS employee_profiles (
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_no  VARCHAR(40),
  designation  VARCHAR(120),
  department   VARCHAR(120),
  trade        VARCHAR(120),
  join_date    DATE,
  mobile       VARCHAR(50),
  updated_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id)
);

CREATE TABLE IF NOT EXISTS requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number        BIGINT GENERATED ALWAYS AS IDENTITY,
  type_id       UUID NOT NULL REFERENCES request_types(id),
  requester_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id    UUID REFERENCES projects(id) ON DELETE SET NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'rejected', 'closed', 'cancelled')),
  data          JSONB NOT NULL DEFAULT '{}'::jsonb,
  hr_data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  fulfil_data   JSONB NOT NULL DEFAULT '{}'::jsonb,
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at     TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_requests_company_status ON requests(company_id, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_requester ON requests(requester_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS request_steps (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id    UUID NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  role_key      VARCHAR(40) NOT NULL,
  label         VARCHAR(120) NOT NULL,
  action        VARCHAR(10) NOT NULL DEFAULT 'approve' CHECK (action IN ('approve', 'hr_review', 'fulfil')),
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  status        VARCHAR(10) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'done', 'rejected', 'skipped')),
  acted_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  acted_at      TIMESTAMPTZ,
  comment       TEXT,
  signature_key VARCHAR(512),
  UNIQUE (request_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_request_steps_active ON request_steps(company_id, role_key) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS request_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id  UUID NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(40) NOT NULL,
  detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_request_events_request ON request_events(request_id, created_at);

CREATE TABLE IF NOT EXISTS user_signatures (
  user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  storage_key   VARCHAR(512) NOT NULL,
  content_type  VARCHAR(100) NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['request_types', 'request_role_holders', 'request_project_roles', 'employee_profiles',
                           'requests', 'request_steps', 'request_events', 'user_signatures'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                  ELSE company_id = current_setting('app.current_company_id', true)::UUID END)
      WITH CHECK (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                       ELSE company_id = current_setting('app.current_company_id', true)::UUID END)$p$, t);
  END LOOP;
END $$;

COMMIT;
