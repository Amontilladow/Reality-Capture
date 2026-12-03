-- 106: invite-only company registration (security remediation phase 1, finding F-04).
--
-- POST /company/register used to be public: anyone could create a tenant on the
-- Enterprise plan with a super_admin account. It now requires a one-time invitation
-- issued by the platform operator (apps/api/scripts/create-company-invite.ts).
--
-- Additive only: one new table, no change to existing tables or data. Only the token's
-- SHA-256 hash is stored, so a database read never reveals a usable token.
-- The table is platform-level (no company_id). Row-level security is on with ONLY the
-- system-bypass policy, so tenant sessions can neither read nor write it.

BEGIN;

CREATE TABLE IF NOT EXISTS company_registration_invites (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash      TEXT NOT NULL UNIQUE,
  invited_email   TEXT NOT NULL,
  note            TEXT,
  expires_at      TIMESTAMPTZ NOT NULL,
  used_at         TIMESTAMPTZ,
  used_company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_company_registration_invites_email
  ON company_registration_invites (lower(invited_email));

ALTER TABLE company_registration_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS system_bypass ON company_registration_invites;
CREATE POLICY system_bypass ON company_registration_invites
  USING (current_setting('app.system_bypass', true) = 'true')
  WITH CHECK (current_setting('app.system_bypass', true) = 'true');

ALTER TABLE company_registration_invites FORCE ROW LEVEL SECURITY;

COMMIT;
