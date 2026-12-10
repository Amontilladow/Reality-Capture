BEGIN;

-- Mail Centre: per-user connected mailboxes (several per user).
-- Separate from email_integrations (065, send-only, one row per provider) on
-- purpose: that table and its live flows are untouched.
-- Secrets (OAuth tokens or an IMAP password) are AES-256-GCM encrypted by the
-- API (CredentialEncryptionService); SQL alone never reveals them.
-- No message content is stored: mail is read live from the provider.
-- Ownership is (company_id, user_id); every query also filters on user_id, and
-- RLS enforces company isolation. There is deliberately no admin policy.

CREATE TABLE IF NOT EXISTS mail_accounts (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id                 UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider                VARCHAR(20)  NOT NULL CHECK (provider IN ('microsoft', 'imap')),
  email                   VARCHAR(320) NOT NULL,
  label                   VARCHAR(120),
  -- IMAP/SMTP host, port, security and username (no secrets). NULL for microsoft.
  config                  JSONB,
  scopes                  TEXT,
  secret_ciphertext       TEXT         NOT NULL, -- access token (microsoft) or password (imap)
  secret_iv               TEXT         NOT NULL,
  secret_auth_tag         TEXT         NOT NULL,
  refresh_ciphertext      TEXT,
  refresh_iv              TEXT,
  refresh_auth_tag        TEXT,
  token_expires_at        TIMESTAMPTZ,
  last_error_code         VARCHAR(50),
  last_error_at           TIMESTAMPTZ,
  last_used_at            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, email)
);

CREATE INDEX IF NOT EXISTS idx_mail_accounts_user ON mail_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_mail_accounts_company ON mail_accounts(company_id);

ALTER TABLE mail_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_accounts;
CREATE POLICY tenant_isolation ON mail_accounts
  USING (company_id = current_setting('app.current_company_id', true)::UUID);

-- Rollback (manual, untested): DROP TABLE IF EXISTS mail_accounts;

INSERT INTO _migrations (filename) VALUES ('114_mail_centre_accounts.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
