BEGIN;

-- OpenInbox mail intake (behind OPENINBOX_ENABLED, off by default) and the OpenInbox Mail page account type.
--
-- HELD: this file lives in pending-migrations/, which the pre-deploy runner never reads, and its number is above
-- APPROVED_MIGRATION_CEILING. It runs only after a reviewed change moves it to migrations/ and raises the ceiling.
--
-- Additive only:
--   * mail_intake_connections: one OpenInbox instance per company (base URL, encrypted Inbox API key, the SHA-256
--     of the webhook token, the polling cursor). The API key is AES-256-GCM encrypted by the API
--     (CredentialEncryptionService); SQL alone never reveals it. The webhook token itself is never stored.
--   * mail_intake_addresses: a receiving address (e.g. ybv-rfi@m4os.com) mapped to one project and one target
--     (RFI, Documents Hub review queue, snag), with the user the item is filed as and the role that is alerted.
--   * mail_intake_items: one row per received message, unique per (company, OpenInbox message id), so a webhook
--     delivered twice files the mail once. Keeps sender, subject and date, and what it became.
--   * mail_accounts.provider CHECK re-created with one more value, 'openinbox'. No row is changed.
-- Every new table has RLS on company_id, like every tenant table.

CREATE TABLE IF NOT EXISTS mail_intake_connections (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID         NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  base_url              VARCHAR(255) NOT NULL,
  api_key_ciphertext    TEXT         NOT NULL,
  api_key_iv            TEXT         NOT NULL,
  api_key_auth_tag      TEXT         NOT NULL,
  webhook_token_hash    CHAR(64)     NOT NULL,
  sync_cursor           VARCHAR(40),
  last_sync_at          TIMESTAMPTZ,
  last_error_code       VARCHAR(50),
  last_error_at         TIMESTAMPTZ,
  created_by            UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE mail_intake_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_intake_connections;
CREATE POLICY tenant_isolation ON mail_intake_connections
  USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
              ELSE company_id = current_setting('app.current_company_id', true)::UUID END);  -- guard: migration 052

CREATE TABLE IF NOT EXISTS mail_intake_addresses (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id              UUID         NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  address                 VARCHAR(320) NOT NULL,
  target                  VARCHAR(20)  NOT NULL CHECK (target IN ('rfi', 'document', 'snag')),
  document_category       VARCHAR(40),
  rfi_discipline          VARCHAR(40),
  file_as_user_id         UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_role              VARCHAR(60),
  allowed_sender_domains  TEXT[]       NOT NULL DEFAULT '{}',
  is_active               BOOLEAN      NOT NULL DEFAULT TRUE,
  created_by              UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT mail_intake_addresses_document_category CHECK (target <> 'document' OR document_category IS NOT NULL),
  CONSTRAINT mail_intake_addresses_lower CHECK (address = LOWER(address))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_intake_addresses_company_address ON mail_intake_addresses (company_id, address);
CREATE INDEX IF NOT EXISTS idx_mail_intake_addresses_project ON mail_intake_addresses (project_id);

ALTER TABLE mail_intake_addresses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_intake_addresses;
CREATE POLICY tenant_isolation ON mail_intake_addresses
  USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
              ELSE company_id = current_setting('app.current_company_id', true)::UUID END);  -- guard: migration 052

CREATE TABLE IF NOT EXISTS mail_intake_items (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  address_id             UUID         REFERENCES mail_intake_addresses(id) ON DELETE SET NULL,
  project_id             UUID         REFERENCES projects(id) ON DELETE SET NULL,
  openinbox_message_id   BIGINT       NOT NULL,
  openinbox_thread_id    BIGINT,
  from_address           VARCHAR(320) NOT NULL,
  from_name              VARCHAR(255),
  subject                VARCHAR(998) NOT NULL DEFAULT '',
  received_at            TIMESTAMPTZ  NOT NULL,
  target                 VARCHAR(20)  CHECK (target IS NULL OR target IN ('rfi', 'document', 'snag')),
  status                 VARCHAR(30)  NOT NULL CHECK (status IN (
                           'processing', 'filed', 'reply_attached', 'pending_review', 'registered',
                           'no_address', 'rejected_sender', 'failed')),
  resource_type          VARCHAR(30),
  resource_id            UUID,
  parent_item_id         UUID         REFERENCES mail_intake_items(id) ON DELETE SET NULL,
  files                  JSONB        NOT NULL DEFAULT '[]'::jsonb,
  body_text              TEXT,
  error_code             VARCHAR(50),
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_intake_items_message ON mail_intake_items (company_id, openinbox_message_id);
CREATE INDEX IF NOT EXISTS idx_mail_intake_items_thread ON mail_intake_items (company_id, openinbox_thread_id);
CREATE INDEX IF NOT EXISTS idx_mail_intake_items_recent ON mail_intake_items (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mail_intake_items_review ON mail_intake_items (project_id) WHERE status = 'pending_review';

ALTER TABLE mail_intake_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_intake_items;
CREATE POLICY tenant_isolation ON mail_intake_items
  USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
              ELSE company_id = current_setting('app.current_company_id', true)::UUID END);  -- guard: migration 052

-- Mail page: OpenInbox as a third account type (config holds { baseUrl }; the secret is the Inbox API key).
ALTER TABLE mail_accounts DROP CONSTRAINT IF EXISTS mail_accounts_provider_check;
ALTER TABLE mail_accounts ADD CONSTRAINT mail_accounts_provider_check CHECK (provider IN ('microsoft', 'imap', 'openinbox'));

-- Rollback (manual, untested):
--   DROP TABLE IF EXISTS mail_intake_items; DROP TABLE IF EXISTS mail_intake_addresses; DROP TABLE IF EXISTS mail_intake_connections;
--   DELETE FROM mail_accounts WHERE provider = 'openinbox';
--   ALTER TABLE mail_accounts DROP CONSTRAINT IF EXISTS mail_accounts_provider_check;
--   ALTER TABLE mail_accounts ADD CONSTRAINT mail_accounts_provider_check CHECK (provider IN ('microsoft', 'imap'));

INSERT INTO _migrations (filename) VALUES ('139_openinbox_mail_intake.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
