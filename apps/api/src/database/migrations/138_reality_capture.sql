BEGIN;

SET LOCAL lock_timeout = '5s';

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 138: Reality Capture as its own module.
--
--   * captures.origin: where a capture came from. Photos added to an issue or a QA/QC record are evidence,
--     not part of the Reality Capture library, until someone adds them to it on purpose.
--   * drawings.camera_map: a floor plan appears in Reality Capture only when it was added there.
--   * bim_models.building_id / level_id: optional building and floor of a model.
--   * plan_registrations: matched points between a floor-plan page and a BIM model, and the fitted transform.
--   * capture_points.model_id: the heading of a panorama inside one model (the table from 001, unused until now).
--
-- Additive only: no row, file or column is removed. The two UPDATEs classify existing rows and can be re-run.
-- Rollback: DROP TABLE plan_registrations; DROP INDEX uq_capture_points_pose;
--   ALTER TABLE capture_points DROP COLUMN model_id; ALTER TABLE bim_models DROP COLUMN building_id, DROP COLUMN level_id;
--   ALTER TABLE drawings DROP COLUMN camera_map; ALTER TABLE captures DROP COLUMN origin;
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE captures ADD COLUMN IF NOT EXISTS origin VARCHAR(20) NOT NULL DEFAULT 'site';
DO $$ BEGIN
  ALTER TABLE captures ADD CONSTRAINT captures_origin_check CHECK (origin IN ('site', 'issue_evidence', 'qaqc_evidence'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Row-level security is forced even for the table owner (migration 052), so without this the two data
-- backfills below would silently match no rows. Lifted for this transaction only (same approach as 090) and
-- restored before COMMIT; a failure rolls the whole transaction back, including this.
ALTER TABLE captures       NO FORCE ROW LEVEL SECURITY;
ALTER TABLE drawings       NO FORCE ROW LEVEL SECURITY;
ALTER TABLE locations      NO FORCE ROW LEVEL SECURITY;
ALTER TABLE issue_captures NO FORCE ROW LEVEL SECURITY;
ALTER TABLE qaqc_captures  NO FORCE ROW LEVEL SECURITY;

-- Existing evidence photos: titled "Evidence: ..." by the issue and QA/QC forms AND still linked to such a record.
UPDATE captures c SET origin = 'issue_evidence'
 WHERE c.origin = 'site' AND c.title LIKE 'Evidence: %'
   AND EXISTS (SELECT 1 FROM issue_captures ic WHERE ic.capture_id = c.id);
UPDATE captures c SET origin = 'qaqc_evidence'
 WHERE c.origin = 'site' AND c.title LIKE 'Evidence: %'
   AND EXISTS (SELECT 1 FROM qaqc_captures qc WHERE qc.capture_id = c.id);

ALTER TABLE drawings ADD COLUMN IF NOT EXISTS camera_map BOOLEAN NOT NULL DEFAULT false;
-- Plans that already hold a camera pin are Reality Capture plans.
UPDATE drawings d SET camera_map = true
 WHERE NOT d.camera_map
   AND EXISTS (SELECT 1 FROM locations l WHERE l.drawing_id = d.id AND l.pin_purpose = 'camera_location');

ALTER TABLE captures       FORCE ROW LEVEL SECURITY;
ALTER TABLE drawings       FORCE ROW LEVEL SECURITY;
ALTER TABLE locations      FORCE ROW LEVEL SECURITY;
ALTER TABLE issue_captures FORCE ROW LEVEL SECURITY;
ALTER TABLE qaqc_captures  FORCE ROW LEVEL SECURITY;

ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS building_id UUID REFERENCES buildings(id) ON DELETE SET NULL;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS level_id    UUID REFERENCES levels(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS plan_registrations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  model_id        UUID NOT NULL REFERENCES bim_models(id) ON DELETE CASCADE,
  drawing_id      UUID NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
  page_number     INTEGER NOT NULL DEFAULT 1,
  page_aspect     DOUBLE PRECISION NOT NULL CHECK (page_aspect > 0),
  points          JSONB NOT NULL,
  a               DOUBLE PRECISION NOT NULL,
  b               DOUBLE PRECISION NOT NULL,
  tx              DOUBLE PRECISION NOT NULL,
  tz              DOUBLE PRECISION NOT NULL,
  floor_y         DOUBLE PRECISION NOT NULL,
  camera_height_m DOUBLE PRECISION NOT NULL DEFAULT 1.6,
  rms_error_m     DOUBLE PRECISION NOT NULL,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (model_id, drawing_id, page_number)
);
CREATE INDEX IF NOT EXISTS idx_plan_registrations_project ON plan_registrations(project_id);
ALTER TABLE plan_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_registrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON plan_registrations;
CREATE POLICY tenant_isolation ON plan_registrations USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
DROP POLICY IF EXISTS system_bypass ON plan_registrations;
CREATE POLICY system_bypass ON plan_registrations USING (current_setting('app.system_bypass', true) = 'true');

ALTER TABLE capture_points ADD COLUMN IF NOT EXISTS model_id UUID REFERENCES bim_models(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_capture_points_pose ON capture_points(capture_id, model_id) WHERE model_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON plan_registrations TO app_user;
  END IF;
END $$;

COMMIT;
