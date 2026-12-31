-- Guards the last 22 tenant_isolation policies that cast an empty company setting to uuid.
--
-- Same defect and same fix as migration 144 (CAD tables); the cause is explained in migration 052, step 4. After
-- any tenant transaction a pooled connection reports app.current_company_id as '' rather than NULL, and an
-- unguarded policy then fails every query without a company, system-bypass ones included, with:
-- invalid input syntax for type uuid: "".
--
-- Same rule as before when a company is set; with no company it now matches no rows instead of raising an
-- error. INSERT and UPDATE use the same expression (no WITH CHECK clause, so USING applies). The system_bypass
-- policies are untouched. No row, column or function changes.
BEGIN;

-- ALTER POLICY needs a brief exclusive lock on each table: give up (and roll back) rather than queue behind a
-- long-running query and hold up live traffic. The runner can simply be run again.
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_usage_log', 'bim_element_status_history', 'document_external_shares', 'email_integrations', 'email_messages',
    'gis_prep_jobs', 'mail_accounts', 'notification_email_deliveries', 'notification_whatsapp_deliveries',
    'progress_report_shares', 'project_join_requests', 'project_organization_members', 'risk_assessment_history',
    'site_drawing_import_batches', 'today_deferrals', 'today_reminders_sent', 'user_ai_connections',
    'webhook_deliveries', 'webhook_endpoints', 'workforce_agent_enrollment_codes', 'zone_progress', 'zone_progress_history'
  ] LOOP
    EXECUTE format(
      'ALTER POLICY tenant_isolation ON %I USING ('
      'CASE WHEN current_setting(''app.current_company_id'', true) = '''' THEN false '
      'ELSE company_id = current_setting(''app.current_company_id'', true)::UUID END)',
      t
    );
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('145_tenant_policy_empty_guard.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
