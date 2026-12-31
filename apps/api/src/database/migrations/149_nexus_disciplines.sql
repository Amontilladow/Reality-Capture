-- 149: NEXUS discipline label per model series, and the stage list each mark was made from. Additive. Rollback:
--   DROP TABLE nexus_model_disciplines; ALTER TABLE nexus_element_stages DROP COLUMN group_key;
BEGIN;

CREATE TABLE IF NOT EXISTS nexus_model_disciplines (
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  series_id   UUID NOT NULL,
  discipline  VARCHAR(20) NOT NULL,
  set_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  set_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, series_id)
);

-- NULL for marks made before this: those are concrete or steel and are classified from the element.
ALTER TABLE nexus_element_stages ADD COLUMN IF NOT EXISTS group_key VARCHAR(20);

ALTER TABLE nexus_model_disciplines ENABLE ROW LEVEL SECURITY;
ALTER TABLE nexus_model_disciplines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nexus_model_disciplines;
CREATE POLICY tenant_isolation ON nexus_model_disciplines USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
DROP POLICY IF EXISTS system_bypass ON nexus_model_disciplines;
CREATE POLICY system_bypass ON nexus_model_disciplines USING (current_setting('app.system_bypass', true) = 'true');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON nexus_model_disciplines TO app_user;
  END IF;
END $$;

COMMIT;
