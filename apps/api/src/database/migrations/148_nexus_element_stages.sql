-- 148: NEXUS stage marking of model elements (rebar, formwork, concrete, stripped; steel delivered, erected, bolted)
-- and the editable share each stage earns. Additive. Rollback:
--   DROP TABLE nexus_element_stages, nexus_stage_shares; ALTER TABLE nexus_measurement_rules DROP COLUMN stage;
BEGIN;

CREATE TABLE IF NOT EXISTS nexus_element_stages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  series_id    UUID NOT NULL,
  ifc_guid     VARCHAR(22) NOT NULL,
  stage        VARCHAR(20) NOT NULL,
  done_on      DATE NOT NULL,
  part_pct     SMALLINT NOT NULL DEFAULT 100 CHECK (part_pct BETWEEN 1 AND 100),
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at  TIMESTAMPTZ,
  removed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  removed_at   TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_nexus_element_stages_active
  ON nexus_element_stages (project_id, series_id, ifc_guid, stage) WHERE removed_at IS NULL;

-- Only rows the project changed are stored; the rest use the application's starting table.
CREATE TABLE IF NOT EXISTS nexus_stage_shares (
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_key   VARCHAR(20) NOT NULL,
  shares      JSONB NOT NULL,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, group_key)
);

-- A BOQ item priced for one stage only (for example a separate formwork item) earns in full when that stage is done.
ALTER TABLE nexus_measurement_rules ADD COLUMN IF NOT EXISTS stage VARCHAR(20);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['nexus_element_stages', 'nexus_stage_shares'] LOOP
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
