BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 128: Site Drawing Hub packages (names and categories).
--
-- A package is ONE upload (one site_drawing_import_batches row). Which drawings belong to it is DERIVED from
-- existing data (the drawing's first revision's import_batch_id); nothing here stores membership and nothing in
-- site_drawings / site_drawing_revisions / site_drawing_import_batches is altered. This migration only adds the
-- two things a person can set: an optional package name and an optional category.
--
--   * site_drawing_package_categories: a configurable list per company (Structural / Civil > Columns, ...).
--     Seeded by the application the first time a company opens it; editable; never hard-coded in code paths.
--   * site_drawing_packages: at most one row per import batch holding the optional name and category. A batch
--     with no row simply shows its uploaded file name and no category. Deleting a batch deletes its row.
--
-- Additive only: two new tables with row-level security like every tenant table. No existing data touched.
-- Rollback (nothing depends on these tables): DROP TABLE site_drawing_packages; DROP TABLE site_drawing_package_categories;
-- Until this migration is released the package view works with default names and no categories.
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS site_drawing_package_categories (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name        VARCHAR(120) NOT NULL,
  group_name  VARCHAR(120) NOT NULL DEFAULT 'Other',
  sort_order  INTEGER      NOT NULL DEFAULT 0,
  is_active   BOOLEAN      NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_site_drawing_package_categories_name
  ON site_drawing_package_categories (company_id, lower(name));

CREATE TABLE IF NOT EXISTS site_drawing_packages (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id       UUID         NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  import_batch_id  UUID         NOT NULL UNIQUE REFERENCES site_drawing_import_batches(id) ON DELETE CASCADE,
  name             VARCHAR(200),
  category_id      UUID         REFERENCES site_drawing_package_categories(id) ON DELETE SET NULL,
  created_by       UUID         REFERENCES users(id),
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_site_drawing_packages_project ON site_drawing_packages (project_id);

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY['site_drawing_package_categories', 'site_drawing_packages'];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      -- CASE form from migration 052: an empty company setting on a reused connection matches no rows, not an error.
      'CREATE POLICY tenant_isolation ON %I USING ('
      'CASE WHEN current_setting(''app.current_company_id'', true) = '''' THEN false '
      'ELSE company_id = current_setting(''app.current_company_id'', true)::UUID END)',
      t
    );
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format(
      'CREATE POLICY system_bypass ON %I USING (current_setting(''app.system_bypass'', true) = ''true'')',
      t
    );
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('128_site_drawing_packages.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
