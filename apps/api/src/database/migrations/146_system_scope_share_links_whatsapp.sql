-- System-scope access for two tables whose code already relies on it but never had the policy.
--
-- document_external_shares (079): a public share link is looked up by its token, before any company is known.
-- notification_whatsapp_deliveries (083): the sweep re-queues lost messages and flags sends with no recorded
-- outcome, for every company. Both run under app.system_bypass, but migration 057 only covered tables that
-- existed then. With no matching policy every share link was refused, and the sweep never found a row.
--
-- Narrower than the usual ALL policy: share links SELECT only (every write there runs in the tenant scope),
-- deliveries SELECT and UPDATE. The tenant_isolation policies are untouched. No row or column changes.
BEGIN;

SET LOCAL lock_timeout = '10s';  -- give up and roll back rather than hold up live traffic; safe to run again

DROP POLICY IF EXISTS system_bypass ON document_external_shares;
CREATE POLICY system_bypass ON document_external_shares FOR SELECT
  USING (current_setting('app.system_bypass', true) = 'true');

DROP POLICY IF EXISTS system_bypass ON notification_whatsapp_deliveries;
CREATE POLICY system_bypass ON notification_whatsapp_deliveries FOR SELECT
  USING (current_setting('app.system_bypass', true) = 'true');

DROP POLICY IF EXISTS system_bypass_update ON notification_whatsapp_deliveries;
CREATE POLICY system_bypass_update ON notification_whatsapp_deliveries FOR UPDATE
  USING (current_setting('app.system_bypass', true) = 'true');

INSERT INTO _migrations (filename) VALUES ('146_system_scope_share_links_whatsapp.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
