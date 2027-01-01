BEGIN;

SET LOCAL lock_timeout = '5s';

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 150: exact camera positions for 360° captures.
--
--   * locations: camera height of one point, a position placed directly in a BIM model (floor point, viewer
--     metres, held against the model's first upload) and optional survey coordinates.
--   * captures.plan_heading_deg: where the centre of a 360° photo faces, clockwise from the top of the floor plan.
--   * survey_registrations: matched survey and model points of one model, and the fitted transform.
--
-- Additive only: no row, file or column is changed or removed. Nothing is filled in from GPS or image metadata.
-- Rollback: DROP TABLE survey_registrations; ALTER TABLE captures DROP COLUMN plan_heading_deg;
--   ALTER TABLE locations DROP COLUMN camera_height_m, DROP COLUMN model_id, DROP COLUMN model_x,
--     DROP COLUMN model_y, DROP COLUMN model_z, DROP COLUMN survey_e, DROP COLUMN survey_n, DROP COLUMN survey_z;
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE locations ADD COLUMN IF NOT EXISTS camera_height_m DOUBLE PRECISION
  CHECK (camera_height_m >= 0 AND camera_height_m <= 10);
ALTER TABLE locations ADD COLUMN IF NOT EXISTS model_id UUID REFERENCES bim_models(id) ON DELETE SET NULL;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS model_x  DOUBLE PRECISION;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS model_y  DOUBLE PRECISION;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS model_z  DOUBLE PRECISION;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS survey_e DOUBLE PRECISION;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS survey_n DOUBLE PRECISION;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS survey_z DOUBLE PRECISION;

ALTER TABLE captures ADD COLUMN IF NOT EXISTS plan_heading_deg DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS survey_registrations (
  model_id    UUID PRIMARY KEY REFERENCES bim_models(id) ON DELETE CASCADE,
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  points      JSONB NOT NULL,
  a           DOUBLE PRECISION NOT NULL,
  b           DOUBLE PRECISION NOT NULL,
  tx          DOUBLE PRECISION NOT NULL,
  tz          DOUBLE PRECISION NOT NULL,
  dy          DOUBLE PRECISION,
  rms_error_m DOUBLE PRECISION NOT NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_survey_registrations_project ON survey_registrations(project_id);
ALTER TABLE survey_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_registrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON survey_registrations;
CREATE POLICY tenant_isolation ON survey_registrations USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
DROP POLICY IF EXISTS system_bypass ON survey_registrations;
CREATE POLICY system_bypass ON survey_registrations USING (current_setting('app.system_bypass', true) = 'true');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON survey_registrations TO app_user;
  END IF;
END $$;

COMMIT;
