BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- M4OS Share: stored (offline) transfers.
--
-- A live share moves files browser to browser and stores nothing. When the
-- signed-in sender ticks "keep link working after I close this tab", the
-- browser ALSO encrypts the files and uploads them to object storage under
-- p2p-shares/<company_id>/<id>/. The key lives only in the share link's
-- #fragment, so stored objects are ciphertext this server cannot read; this
-- table holds no file names or contents, only sizes and lifecycle.
--
--   id           the share/room id the browser generated (random, url-safe)
--   status       uploading -> ready; deleted once removed (sender or expiry)
--   total_bytes  plaintext bytes declared at creation; counts toward the
--                per-user quota while the share is live
--   objects      { "<object>": { "size": <expected ciphertext bytes>,
--                                "upload": "<multipart upload id>" } }
--                object = "manifest" or the file index ("0", "1", ...)
--   expires_at   creation + 15 days; the hourly cleanup removes it after
-- ══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS share_transfers (
  id           VARCHAR(64)  PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{16,64}$'),
  company_id   UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id      UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       VARCHAR(12)  NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready', 'deleted')),
  file_count   INTEGER      NOT NULL CHECK (file_count BETWEEN 1 AND 100),
  total_bytes  BIGINT       NOT NULL CHECK (total_bytes >= 0),
  objects      JSONB        NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ  NOT NULL,
  deleted_at   TIMESTAMPTZ
);

-- Quota sum and "my shares" list.
CREATE INDEX IF NOT EXISTS idx_share_transfers_user_live
  ON share_transfers (user_id) WHERE status <> 'deleted';
-- Hourly cleanup scan.
CREATE INDEX IF NOT EXISTS idx_share_transfers_expiry
  ON share_transfers (expires_at) WHERE status <> 'deleted';

ALTER TABLE share_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_transfers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON share_transfers;
CREATE POLICY tenant_isolation ON share_transfers USING (
  CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
  ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
-- Public link lookup (no company known yet) and the cross-tenant expiry cron.
DROP POLICY IF EXISTS system_bypass ON share_transfers;
CREATE POLICY system_bypass ON share_transfers USING (current_setting('app.system_bypass', true) = 'true');

-- Grants for app_user come from 052's ALTER DEFAULT PRIVILEGES.

INSERT INTO _migrations (filename) VALUES ('113_share_transfers.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
