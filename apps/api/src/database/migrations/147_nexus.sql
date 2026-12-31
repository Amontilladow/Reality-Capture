-- ══════════════════════════════════════════════════════════════════════════
-- Migration 147: M4OS NEXUS (planning, BOQ, BIM mapping, QS, cost).
--
-- Additive only: new tables, nothing existing is changed.
-- IFC elements and quantities stay where the IFC service writes them (bim_elements, bim_element_quantities);
-- NEXUS stores the links to them by (model series, GlobalId) so they survive new model revisions.
--
-- Rollback: DROP TABLE nexus_executed_quantities, nexus_qs_adjustments, nexus_activity_links, nexus_element_links,
--   nexus_measurement_rules, nexus_boq_items, nexus_boq_revisions, nexus_model_series, nexus_progress_updates,
--   nexus_assignments, nexus_resources, nexus_relationships, nexus_activities, nexus_wbs, nexus_calendars,
--   nexus_schedule_revisions;
-- ══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS nexus_schedule_revisions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision_no           INTEGER NOT NULL,
  source                VARCHAR(20) NOT NULL CHECK (source IN ('p6_xer', 'p6_xml', 'msp_xml')),
  name                  VARCHAR(255) NOT NULL,
  file_name             VARCHAR(255) NOT NULL,
  storage_key           VARCHAR(1000) NOT NULL,
  file_sha256           CHAR(64) NOT NULL,
  data_date             TIMESTAMP,
  project_finish        TIMESTAMP,
  warnings              JSONB NOT NULL DEFAULT '[]',
  is_baseline           BOOLEAN NOT NULL DEFAULT false,
  baseline_approved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  baseline_approved_at  TIMESTAMPTZ,
  imported_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, revision_no)
);

CREATE TABLE IF NOT EXISTS nexus_calendars (
  revision_id    UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ext_id         VARCHAR(64) NOT NULL,
  name           VARCHAR(255) NOT NULL,
  hours_per_day  NUMERIC(5,2) NOT NULL,
  weekdays       INTEGER[] NOT NULL,
  holidays       TEXT[] NOT NULL DEFAULT '{}',
  extra_days     TEXT[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (revision_id, ext_id)
);

CREATE TABLE IF NOT EXISTS nexus_wbs (
  revision_id    UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ext_id         VARCHAR(64) NOT NULL,
  parent_ext_id  VARCHAR(64),
  code           VARCHAR(255) NOT NULL DEFAULT '',
  name           VARCHAR(500) NOT NULL DEFAULT '',
  seq            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (revision_id, ext_id)
);

CREATE TABLE IF NOT EXISTS nexus_activities (
  revision_id           UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id            UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ext_id                VARCHAR(64) NOT NULL,
  code                  VARCHAR(100) NOT NULL,
  name                  VARCHAR(500) NOT NULL DEFAULT '',
  wbs_ext_id            VARCHAR(64),
  calendar_ext_id       VARCHAR(64),
  type                  VARCHAR(20) NOT NULL,
  original_duration_h   NUMERIC(12,2) NOT NULL DEFAULT 0,
  remaining_duration_h  NUMERIC(12,2) NOT NULL DEFAULT 0,
  planned_start         TIMESTAMP,
  planned_finish        TIMESTAMP,
  actual_start          TIMESTAMP,
  actual_finish         TIMESTAMP,
  src_early_start       TIMESTAMP,
  src_early_finish      TIMESTAMP,
  src_total_float_h     NUMERIC(12,2),
  early_start           TIMESTAMP,
  early_finish          TIMESTAMP,
  late_start            TIMESTAMP,
  late_finish           TIMESTAMP,
  total_float_h         NUMERIC(12,2),
  free_float_h          NUMERIC(12,2),
  is_critical           BOOLEAN NOT NULL DEFAULT false,
  pct                   NUMERIC(5,2) NOT NULL DEFAULT 0,
  constraint_type       VARCHAR(10),
  constraint_date       TIMESTAMP,
  cost                  NUMERIC(18,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (revision_id, ext_id),
  UNIQUE (revision_id, code)
);

CREATE TABLE IF NOT EXISTS nexus_relationships (
  revision_id  UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pred_ext_id  VARCHAR(64) NOT NULL,
  succ_ext_id  VARCHAR(64) NOT NULL,
  type         CHAR(2) NOT NULL CHECK (type IN ('FS', 'SS', 'FF', 'SF')),
  lag_h        NUMERIC(12,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nexus_relationships_rev ON nexus_relationships (revision_id);

CREATE TABLE IF NOT EXISTS nexus_resources (
  revision_id  UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ext_id       VARCHAR(64) NOT NULL,
  name         VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (revision_id, ext_id)
);

CREATE TABLE IF NOT EXISTS nexus_assignments (
  revision_id      UUID NOT NULL REFERENCES nexus_schedule_revisions(id) ON DELETE CASCADE,
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  activity_ext_id  VARCHAR(64) NOT NULL,
  resource_ext_id  VARCHAR(64) NOT NULL,
  units            NUMERIC(18,4) NOT NULL DEFAULT 0,
  cost             NUMERIC(18,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nexus_assignments_rev ON nexus_assignments (revision_id);

CREATE TABLE IF NOT EXISTS nexus_progress_updates (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  activity_code  VARCHAR(100) NOT NULL,
  as_of          DATE NOT NULL,
  pct            NUMERIC(5,2) NOT NULL CHECK (pct BETWEEN 0 AND 100),
  actual_start   DATE,
  actual_finish  DATE,
  note           VARCHAR(1000),
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_nexus_progress_project ON nexus_progress_updates (project_id, activity_code, as_of DESC);

-- A series is one discipline model through its revisions. Without a row, a model's series is its edit chain.
CREATE TABLE IF NOT EXISTS nexus_model_series (
  model_id    UUID PRIMARY KEY REFERENCES bim_models(id) ON DELETE CASCADE,
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  series_id   UUID NOT NULL,
  set_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  set_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nexus_boq_revisions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision_no  INTEGER NOT NULL,
  file_name    VARCHAR(255) NOT NULL,
  storage_key  VARCHAR(1000) NOT NULL,
  currency     VARCHAR(3) NOT NULL DEFAULT 'AED',
  status       VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  warnings     JSONB NOT NULL DEFAULT '[]',
  approved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at  TIMESTAMPTZ,
  imported_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, revision_no)
);

CREATE TABLE IF NOT EXISTS nexus_boq_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  boq_revision_id  UUID NOT NULL REFERENCES nexus_boq_revisions(id) ON DELETE CASCADE,
  item_no          VARCHAR(100) NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  unit             VARCHAR(30) NOT NULL DEFAULT '',
  quantity         NUMERIC(18,3) NOT NULL,
  rate             NUMERIC(18,4) NOT NULL,
  amount           NUMERIC(18,2) NOT NULL,
  section          TEXT,
  trade            VARCHAR(255),
  row_no           INTEGER NOT NULL,
  UNIQUE (boq_revision_id, item_no)
);

CREATE TABLE IF NOT EXISTS nexus_measurement_rules (
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_no        VARCHAR(100) NOT NULL,
  quantity_name  VARCHAR(255) NOT NULL,
  factor         NUMERIC(18,9) NOT NULL DEFAULT 1,
  deduction      NUMERIC(18,3) NOT NULL DEFAULT 0,
  addition       NUMERIC(18,3) NOT NULL DEFAULT 0,
  note           VARCHAR(1000),
  updated_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, item_no)
);

CREATE TABLE IF NOT EXISTS nexus_element_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_no        VARCHAR(100) NOT NULL,
  series_id      UUID NOT NULL,
  ifc_guid       VARCHAR(22) NOT NULL,
  quantity_name  VARCHAR(255) NOT NULL,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  removed_at     TIMESTAMPTZ
);
-- One quantity of one element is measured by one BOQ item only: the duplicate-measurement guard.
CREATE UNIQUE INDEX IF NOT EXISTS uq_nexus_element_links_active
  ON nexus_element_links (project_id, series_id, ifc_guid, quantity_name) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_nexus_element_links_item ON nexus_element_links (project_id, item_no);

CREATE TABLE IF NOT EXISTS nexus_activity_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  activity_code  VARCHAR(100) NOT NULL,
  series_id      UUID NOT NULL,
  ifc_guid       VARCHAR(22) NOT NULL,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  removed_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_nexus_activity_links_active
  ON nexus_activity_links (project_id, activity_code, series_id, ifc_guid) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS nexus_qs_adjustments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_no          VARCHAR(100) NOT NULL,
  series_id        UUID NOT NULL,
  ifc_guid         VARCHAR(22) NOT NULL,
  quantity_name    VARCHAR(255) NOT NULL,
  model_id         UUID NOT NULL,
  boq_revision_id  UUID NOT NULL REFERENCES nexus_boq_revisions(id),
  original_qty     NUMERIC(18,6) NOT NULL,
  adjusted_qty     NUMERIC(18,6) NOT NULL,
  reason           VARCHAR(1000) NOT NULL,
  status           VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  review_note      VARCHAR(1000)
);
CREATE INDEX IF NOT EXISTS idx_nexus_adjustments_item ON nexus_qs_adjustments (project_id, item_no);

CREATE TABLE IF NOT EXISTS nexus_executed_quantities (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_no      VARCHAR(100) NOT NULL,
  period       DATE NOT NULL,
  quantity     NUMERIC(18,3) NOT NULL,
  note         VARCHAR(1000),
  status       VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_nexus_executed_item ON nexus_executed_quantities (project_id, item_no);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['nexus_schedule_revisions', 'nexus_calendars', 'nexus_wbs', 'nexus_activities', 'nexus_relationships',
    'nexus_resources', 'nexus_assignments', 'nexus_progress_updates', 'nexus_model_series', 'nexus_boq_revisions',
    'nexus_boq_items', 'nexus_measurement_rules', 'nexus_element_links', 'nexus_activity_links', 'nexus_qs_adjustments',
    'nexus_executed_quantities'] LOOP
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
