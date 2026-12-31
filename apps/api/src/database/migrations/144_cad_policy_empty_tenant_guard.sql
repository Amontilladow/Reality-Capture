-- CAD Agent: guard the four tenant_isolation policies of migration 129 against an empty company setting.
--
-- After any tenant transaction, a pooled connection reports app.current_company_id as '' rather than NULL
-- (explained in migration 052, step 4). Migration 129 created its policies without the CASE guard, so the next
-- system-scope query on that connection failed with: invalid input syntax for type uuid: "". That stopped the
-- CAD lease sweep, so jobs of a workstation that went away were never re-queued, and could fail the workstation
-- token check and enrollment in the same way.
--
-- Same rule as before when a company is set; with no company it now matches no rows instead of raising an
-- error. INSERT and UPDATE use the same expression (no WITH CHECK clause, so USING applies). The system_bypass
-- policies are untouched. No row, column or function changes.
BEGIN;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['cad_agent_enrollment_codes', 'cad_agents', 'cad_jobs', 'cad_job_events'] LOOP
    EXECUTE format(
      'ALTER POLICY tenant_isolation ON %I USING ('
      'CASE WHEN current_setting(''app.current_company_id'', true) = '''' THEN false '
      'ELSE company_id = current_setting(''app.current_company_id'', true)::UUID END)',
      t
    );
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('144_cad_policy_empty_tenant_guard.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
