-- Guard the remaining 22 tenant_isolation policies against an empty company setting.
--
-- After any tenant transaction, a pooled connection reports app.current_company_id as '' rather than NULL
-- (explained in migration 052, step 4). These policies were created after 052 without its CASE guard, so the next
-- query without a tenant on that connection, system-bypass queries included, failed with:
-- invalid input syntax for type uuid: "". Migration 144 fixed the same defect on the four CAD Agent tables.
--
-- Same rule as before when a company is set; with no company it now matches no rows instead of raising an error.
-- INSERT and UPDATE use the same expression (no WITH CHECK clause, so USING applies). The system_bypass policies
-- and the forced-RLS setting of each table are untouched. No row, column or function changes.
--
-- A policy is rewritten only if it is the plain company_id comparison (or already guarded). Any other rule stops the
-- migration with nothing changed, so a stricter policy can never be replaced by this one unnoticed.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  t TEXT;
  rule TEXT;
  setting CONSTANT TEXT := 'current_setting(''app.current_company_id''::text, true)';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_usage_log', 'bim_element_status_history', 'document_external_shares', 'email_integrations', 'email_messages',
    'gis_prep_jobs', 'mail_accounts', 'notification_email_deliveries', 'notification_whatsapp_deliveries',
    'progress_report_shares', 'project_join_requests', 'project_organization_members', 'risk_assessment_history',
    'site_drawing_import_batches', 'today_deferrals', 'today_reminders_sent', 'user_ai_connections',
    'webhook_deliveries', 'webhook_endpoints', 'workforce_agent_enrollment_codes', 'zone_progress',
    'zone_progress_history'
  ] LOOP
    SELECT btrim(regexp_replace(qual, '\s+', ' ', 'g')) || coalesce(' WITH CHECK ' || with_check, '') INTO rule
    FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'tenant_isolation';

    IF rule IS NULL OR rule NOT IN (
      '(company_id = (' || setting || ')::uuid)',
      'CASE WHEN (' || setting || ' = ''''::text) THEN false ELSE (company_id = (' || setting || ')::uuid) END'
    ) THEN
      RAISE EXCEPTION 'tenant_isolation on % is not the expected company_id rule: %', t, coalesce(rule, '(missing)');
    END IF;

    EXECUTE format(
      'ALTER POLICY tenant_isolation ON %I USING ('
      'CASE WHEN current_setting(''app.current_company_id'', true) = '''' THEN false '
      'ELSE company_id = current_setting(''app.current_company_id'', true)::UUID END)',
      t
    );
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('145_tenant_policy_empty_tenant_guard.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
