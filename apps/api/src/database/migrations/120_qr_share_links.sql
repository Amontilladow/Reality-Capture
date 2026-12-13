-- QR / share links: a revocable, optionally expiring link to ONE site drawing or ONE Engineering Library
-- document, created by a signed-in user so the item can be opened or downloaded by someone else.
-- Additive only: one new table, nothing existing is altered, dropped or rewritten.
--
-- The link token is a random 192-bit secret shown once at creation; only its SHA-256 hash is stored here.
-- access_mode: 'members' = a signed-in user of the same company; 'public' = anyone holding the link.
-- The Private Vault is deliberately not a possible entity_type.

CREATE TABLE IF NOT EXISTS qr_share_links (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  entity_type      VARCHAR(30) NOT NULL CHECK (entity_type IN ('site_drawing', 'library_document')),
  entity_id        UUID NOT NULL,
  project_id       UUID REFERENCES projects(id) ON DELETE CASCADE,
  -- The drawing revision that was current when the link was made, so a scan of an old link can say it is out of date.
  revision_id      UUID REFERENCES site_drawing_revisions(id) ON DELETE SET NULL,
  token_hash       CHAR(64) NOT NULL UNIQUE,
  access_mode      VARCHAR(10) NOT NULL CHECK (access_mode IN ('members', 'public')),
  label            VARCHAR(200),
  expires_at       TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ,
  revoked_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  view_count       INTEGER NOT NULL DEFAULT 0,
  download_count   INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_qr_share_links_entity ON qr_share_links(company_id, entity_type, entity_id) WHERE revoked_at IS NULL;

ALTER TABLE qr_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE qr_share_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON qr_share_links;
CREATE POLICY tenant_isolation ON qr_share_links
  USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
              ELSE company_id = current_setting('app.current_company_id', true)::UUID END)
  WITH CHECK (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                   ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
-- The public link lookup has no company yet (it is found BY the token), so it runs under the explicit system bypass.
-- Read-only on purpose: the bypass can find a link by its token but can never change or delete any company's links.
DROP POLICY IF EXISTS system_bypass ON qr_share_links;
CREATE POLICY system_bypass ON qr_share_links FOR SELECT USING (current_setting('app.system_bypass', true) = 'true');
