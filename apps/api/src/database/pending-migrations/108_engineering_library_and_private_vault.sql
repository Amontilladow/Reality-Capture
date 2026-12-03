-- ══════════════════════════════════════════════════════════════════════════
-- Migration 108: Engineering Library (shared, company-scoped) + Private Storage Vault (Platform Owner only)
--
-- STAGED, NOT RELEASED: this file lives in database/pending-migrations/, outside the folder the pre-deploy
-- runner reads, and is numbered above APPROVED_MIGRATION_CEILING (107). A deploy therefore never runs it. To
-- release it (separate, explicitly approved step): move it into database/migrations/ AND raise the ceiling to 108
-- in migration-selection.ts (and its REPOSITORY GUARD expectations) in the same reviewed change. Additive only (new tables, indexes, policies); no existing table or row is touched. Reversible:
-- see docs/security/rollback/108_down.sql.
--
-- Engineering Library: company_id + tenant_isolation RLS, same as every other tenant table. Documents are
-- never hard-deleted by a team member; only the verified Platform Owner (enforced in the API) may soft-delete
-- and later permanently erase.
--
-- Private Vault: NO company_id and NO tenant policy. Rows are visible only when the transaction sets
-- app.platform_owner = 'true', which only DatabaseService.withPlatformOwner() does, and that is only reached
-- through PlatformOwnerGuard. app.system_bypass is deliberately NOT honoured here.
-- ══════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── Engineering Library ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS library_categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  slug        VARCHAR(80)  NOT NULL,
  name        VARCHAR(120) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_system   BOOLEAN NOT NULL DEFAULT false,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, slug)
);

CREATE TABLE IF NOT EXISTS library_documents (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id       UUID REFERENCES library_categories(id) ON DELETE SET NULL,
  title             VARCHAR(300) NOT NULL,
  description       TEXT,
  tags              TEXT[] NOT NULL DEFAULT '{}',
  original_filename VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(150) NOT NULL,
  size_bytes        BIGINT NOT NULL CHECK (size_bytes >= 0),
  storage_key       VARCHAR(512) NOT NULL,
  current_version   INTEGER NOT NULL DEFAULT 1,
  uploaded_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ,
  deleted_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  search_vector     TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(original_filename, ''))
  ) STORED,
  UNIQUE (storage_key)
);

CREATE INDEX IF NOT EXISTS idx_library_documents_company_active ON library_documents(company_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_library_documents_category       ON library_documents(category_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_library_documents_tags           ON library_documents USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_library_documents_search         ON library_documents USING GIN (search_vector);

-- File history. v1 is the original upload; later versions can only be added by the Platform Owner and never
-- replace an earlier object (every version keeps its own immutable storage key).
CREATE TABLE IF NOT EXISTS library_document_versions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_id       UUID NOT NULL REFERENCES library_documents(id) ON DELETE CASCADE,
  version_no        INTEGER NOT NULL,
  storage_key       VARCHAR(512) NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(150) NOT NULL,
  size_bytes        BIGINT NOT NULL CHECK (size_bytes >= 0),
  uploaded_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_no),
  UNIQUE (storage_key)
);
CREATE INDEX IF NOT EXISTS idx_library_versions_document ON library_document_versions(document_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['library_categories', 'library_documents', 'library_document_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    -- CASE form from migration 052: an empty-string GUC on a pooled connection filters rows instead of raising.
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                  ELSE company_id = current_setting('app.current_company_id', true)::UUID END)
      WITH CHECK (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                       ELSE company_id = current_setting('app.current_company_id', true)::UUID END)$p$, t);
  END LOOP;
END $$;

-- ── Private Storage Vault (Platform Owner only; platform-wide, not tenant data) ─────────────────────────

CREATE TABLE IF NOT EXISTS platform_vault_folders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   UUID REFERENCES platform_vault_folders(id) ON DELETE RESTRICT,
  name        VARCHAR(255) NOT NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Sibling names are unique case-insensitively; NULL parent (root) handled by COALESCE.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vault_folder_sibling
  ON platform_vault_folders (COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::UUID), lower(name));

CREATE TABLE IF NOT EXISTS platform_vault_files (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_id         UUID REFERENCES platform_vault_folders(id) ON DELETE RESTRICT,
  name              VARCHAR(255) NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(150) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes        BIGINT NOT NULL CHECK (size_bytes >= 0),
  storage_key       VARCHAR(512) NOT NULL UNIQUE,
  notes             TEXT,
  uploaded_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vault_file_sibling
  ON platform_vault_files (COALESCE(folder_id, '00000000-0000-0000-0000-000000000000'::UUID), lower(name));
CREATE INDEX IF NOT EXISTS idx_vault_files_folder ON platform_vault_files(folder_id);

-- Separate from audit_log on purpose: audit_log is company-scoped and readable by company admins through the
-- audit endpoints; the vault trail (including file names) must not be.
CREATE TABLE IF NOT EXISTS platform_vault_audit (
  id             BIGSERIAL PRIMARY KEY,
  user_id        UUID,
  user_email     VARCHAR(255),
  action         VARCHAR(60) NOT NULL,
  resource_type  VARCHAR(40) NOT NULL,
  resource_id    UUID,
  resource_label VARCHAR(500),
  metadata       JSONB,
  ip_address     INET,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vault_audit_time ON platform_vault_audit(occurred_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_vault_folders', 'platform_vault_files', 'platform_vault_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS platform_owner_only ON %I', t);
    EXECUTE format($p$CREATE POLICY platform_owner_only ON %I
      USING (current_setting('app.platform_owner', true) = 'true')
      WITH CHECK (current_setting('app.platform_owner', true) = 'true')$p$, t);
  END LOOP;
END $$;

-- The audit trail is append-only for the application role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON library_categories, library_documents, library_document_versions,
                                            platform_vault_folders, platform_vault_files TO app_user;
    GRANT SELECT, INSERT ON platform_vault_audit TO app_user;
    GRANT USAGE, SELECT ON SEQUENCE platform_vault_audit_id_seq TO app_user;
  END IF;
END $$;

COMMIT;
