-- ══════════════════════════════════════════════════════════════════════════
-- Migration 155: AMNEX by M4OS (HSE): hazards, risk assessments, inspections, incidents, corrective actions.
--
-- Additive only: new tables, nothing existing is changed.
--
-- Rollback: DROP TABLE amnex_events, amnex_files, amnex_actions, amnex_incidents, amnex_inspections,
--   amnex_templates, amnex_assessment_revisions, amnex_assessments, amnex_hazards, amnex_man_hours, amnex_settings;
-- ══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS amnex_settings (
  project_id  UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  matrix      JSONB NOT NULL,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Hours worked per month: the denominator of TRIR and LTIFR. contractor_id NULL is the project total.
CREATE TABLE IF NOT EXISTS amnex_man_hours (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  month          DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
  contractor_id  UUID REFERENCES project_contractors(id) ON DELETE CASCADE,
  hours          NUMERIC(14,1) NOT NULL CHECK (hours > 0),
  updated_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_man_hours_total ON amnex_man_hours (project_id, month) WHERE contractor_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_man_hours_contractor ON amnex_man_hours (project_id, month, contractor_id) WHERE contractor_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS amnex_hazards (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                  INTEGER NOT NULL,
  client_request_id    UUID,
  kind                 VARCHAR(12) NOT NULL CHECK (kind IN ('hazard', 'observation')),
  title                VARCHAR(200) NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  category             VARCHAR(30) NOT NULL,
  activity             VARCHAR(200),
  location_id          UUID REFERENCES locations(id) ON DELETE SET NULL,
  area                 VARCHAR(200),
  contractor_id        UUID REFERENCES project_contractors(id) ON DELETE SET NULL,
  likelihood           SMALLINT NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  severity             SMALLINT NOT NULL CHECK (severity BETWEEN 1 AND 5),
  residual_likelihood  SMALLINT CHECK (residual_likelihood BETWEEN 1 AND 5),
  residual_severity    SMALLINT CHECK (residual_severity BETWEEN 1 AND 5),
  controls             JSONB NOT NULL DEFAULT '[]',
  responsible_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  review_date          DATE,
  status               VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'approved', 'closed')),
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);

CREATE TABLE IF NOT EXISTS amnex_assessments (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id         UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL,
  client_request_id  UUID,
  kind               VARCHAR(4) NOT NULL CHECK (kind IN ('risk', 'jsa', 'jha')),
  title              VARCHAR(200) NOT NULL,
  activity           VARCHAR(200),
  location_id        UUID REFERENCES locations(id) ON DELETE SET NULL,
  contractor_id      UUID REFERENCES project_contractors(id) ON DELETE SET NULL,
  assessment_rows    JSONB NOT NULL DEFAULT '[]',
  revision           INTEGER NOT NULL DEFAULT 1,
  status             VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  review_date        DATE,
  return_note        VARCHAR(1000),
  approved_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at        TIMESTAMPTZ,
  submitted_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);

-- Every approved revision, kept as it was approved.
CREATE TABLE IF NOT EXISTS amnex_assessment_revisions (
  assessment_id    UUID NOT NULL REFERENCES amnex_assessments(id) ON DELETE CASCADE,
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  revision         INTEGER NOT NULL,
  assessment_rows  JSONB NOT NULL,
  approved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (assessment_id, revision)
);

-- A published version is never edited: editing makes the next version of the same family.
CREATE TABLE IF NOT EXISTS amnex_templates (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  family_id   UUID NOT NULL,
  name        VARCHAR(200) NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  status      VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  items       JSONB NOT NULL DEFAULT '[]',
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (family_id, version)
);
CREATE INDEX IF NOT EXISTS idx_amnex_templates_project ON amnex_templates (project_id);

CREATE TABLE IF NOT EXISTS amnex_inspections (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id         UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL,
  client_request_id  UUID,
  template_id        UUID REFERENCES amnex_templates(id) ON DELETE SET NULL,
  -- The checklist as it stood when the inspection was started.
  template_name      VARCHAR(200) NOT NULL,
  template_version   INTEGER NOT NULL,
  items              JSONB NOT NULL,
  answers            JSONB NOT NULL DEFAULT '{}',
  location_id        UUID REFERENCES locations(id) ON DELETE SET NULL,
  area               VARCHAR(200),
  contractor_id      UUID REFERENCES project_contractors(id) ON DELETE SET NULL,
  status             VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'returned')),
  inspector_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  signed_name        VARCHAR(200),
  signed_at          TIMESTAMPTZ,
  reviewed_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at        TIMESTAMPTZ,
  review_note        VARCHAR(1000),
  pass_count         INTEGER NOT NULL DEFAULT 0,
  fail_count         INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);

CREATE TABLE IF NOT EXISTS amnex_incidents (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id         UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL,
  client_request_id  UUID,
  type               VARCHAR(30) NOT NULL,
  severity           SMALLINT NOT NULL CHECK (severity BETWEEN 1 AND 5),
  potential_severity SMALLINT CHECK (potential_severity BETWEEN 1 AND 5),
  title              VARCHAR(200) NOT NULL,
  description        TEXT NOT NULL,
  occurred_at        TIMESTAMPTZ NOT NULL,
  location_id        UUID REFERENCES locations(id) ON DELETE SET NULL,
  area               VARCHAR(200),
  contractor_id      UUID REFERENCES project_contractors(id) ON DELETE SET NULL,
  immediate_actions  TEXT,
  lost_days          INTEGER NOT NULL DEFAULT 0 CHECK (lost_days >= 0),
  restricted_days INTEGER NOT NULL DEFAULT 0 CHECK (restricted_days >= 0),
  first_aid_given BOOLEAN NOT NULL DEFAULT FALSE,
  authority_notified_at TIMESTAMPTZ,
  authority_reference TEXT,
  -- Personal information: returned only to readers with the 'confidential' capability.
  persons            JSONB NOT NULL DEFAULT '[]',
  witnesses          JSONB NOT NULL DEFAULT '[]',
  investigation      JSONB NOT NULL DEFAULT '{}',
  status             VARCHAR(20) NOT NULL DEFAULT 'reported'
                     CHECK (status IN ('reported', 'investigating', 'pending_approval', 'approved', 'closed')),
  reported_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  submitted_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at        TIMESTAMPTZ,
  closed_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at          TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);

CREATE TABLE IF NOT EXISTS amnex_actions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                  INTEGER NOT NULL,
  client_request_id    UUID,
  source_type          VARCHAR(20) NOT NULL CHECK (source_type IN
                       ('incident','inspection','hazard','assessment','audit','environmental','management_review','permit','manual')),
  source_id            UUID,
  -- Names the finding inside the source (a checklist item), so saving the source again updates its action.
  source_key           VARCHAR(64),
  title                VARCHAR(300) NOT NULL,
  description          TEXT,
  action_type          VARCHAR(12) NOT NULL DEFAULT 'corrective' CHECK (action_type IN ('corrective', 'preventive')),
  priority             VARCHAR(10) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  assignee_id          UUID REFERENCES users(id) ON DELETE SET NULL,
  contractor_id        UUID REFERENCES project_contractors(id) ON DELETE SET NULL,
  due_date             DATE,
  status               VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'pending_verification', 'closed')),
  completed_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at         TIMESTAMPTZ,
  verified_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at            TIMESTAMPTZ,
  overdue_notified_at  TIMESTAMPTZ,
  escalated_at         TIMESTAMPTZ,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_actions_source ON amnex_actions (source_type, source_id, source_key) WHERE source_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_amnex_actions_due ON amnex_actions (due_date) WHERE status <> 'closed';

-- A double tap or a resent request creates one record.
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_hazards_request ON amnex_hazards (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_assessments_request ON amnex_assessments (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_inspections_request ON amnex_inspections (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_incidents_request ON amnex_incidents (project_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amnex_actions_request ON amnex_actions (project_id, client_request_id) WHERE client_request_id IS NOT NULL;

-- Evidence on an AMNEX record. Controlled HSE documents stay in the Documents Hub.
CREATE TABLE IF NOT EXISTS amnex_files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type   VARCHAR(12) NOT NULL CHECK (entity_type IN ('hazard', 'assessment', 'inspection', 'incident', 'action')),
  entity_id     UUID NOT NULL,
  storage_key   VARCHAR(1000) NOT NULL,
  file_name     VARCHAR(255) NOT NULL,
  size_bytes    BIGINT NOT NULL,
  note          VARCHAR(500),
  uploaded_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (storage_key)
);
CREATE INDEX IF NOT EXISTS idx_amnex_files_entity ON amnex_files (entity_type, entity_id);

-- Who moved a record from what to what, and why.
CREATE TABLE IF NOT EXISTS amnex_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type  VARCHAR(12) NOT NULL,
  entity_id    UUID NOT NULL,
  action       VARCHAR(40) NOT NULL,
  from_status  VARCHAR(24),
  to_status    VARCHAR(24),
  note         VARCHAR(2000),
  user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_amnex_events_entity ON amnex_events (entity_type, entity_id, created_at);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['amnex_settings', 'amnex_man_hours', 'amnex_hazards', 'amnex_assessments', 'amnex_assessment_revisions',
    'amnex_templates', 'amnex_inspections', 'amnex_incidents', 'amnex_actions', 'amnex_files', 'amnex_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (
      CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
      ELSE company_id = current_setting('app.current_company_id', true)::UUID END)$p$, t);
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format($p$CREATE POLICY system_bypass ON %I USING (current_setting('app.system_bypass', true) = 'true')$p$, t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
