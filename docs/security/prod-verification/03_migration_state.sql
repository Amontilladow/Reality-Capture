-- READ-ONLY: which migrations production has applied.   (revision 2, 3 December 2026)
-- NOT APPROVED FOR EXECUTION. Run only after the owner has reviewed this source and given written approval.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f 03_migration_state.sql
--
-- Only file names and timestamps in _migrations, two catalog lookups and one information_schema lookup are read.
-- If the table _migrations does not exist the first statement fails: that is itself the finding.
--
-- How the two manifests below were produced and how they are kept honest:
--  1. APPLIED manifest = every SQL file on the git branch main at the commit recorded in its header comment.
--     ASSUMPTION for the owner to confirm: production's last deploy was built from that commit, so exactly
--     these files are expected to be recorded in _migrations. If production was deployed from an older commit,
--     the "missing" result will list the newer files; that is information, not an error in the database.
--  2. PENDING manifest = SQL files that exist in the working tree of the remediation branch but not on main
--     (after the 2026-12-03 release only 106 is pending). It is not applied by anything other than the release runner under its ceiling. The expected state before the 106 release is that 106 is not recorded; after it, 106 is recorded and nothing is pending.
--     After a separately approved release, the expected state changes only by the files that release contains.
--  3. Files above 105 are therefore handled explicitly by the PENDING manifest, not by a hard-coded number.
--     The check "unknown to both manifests" covers every migration number, not only numbers above 105.
--  4. The repository has no file numbered 030 (the sequence jumps from 029 to 031) and has two files numbered 052;
--     both are as they are in the repository and the manifest follows the files, not the numbers.
--  5. The manifests are regenerated and verified by apps/api/test/scripts/migration-manifest.sh
--     (generate / check). check exits non-zero if either embedded list differs from the repository.
-- Tested only on disposable local databases with synthetic data.
BEGIN READ ONLY;

\echo '== 0. Environment (record this with the output)'
SELECT current_database() AS database, current_user AS connected_as, current_setting('server_version') AS server_version,
       current_setting('transaction_read_only') AS read_only_transaction;

\echo '== 1. Applied migrations, newest first (top 8)'
SELECT filename, applied_at FROM _migrations ORDER BY filename DESC LIMIT 8;

\echo '== 2. Reconciliation against the manifests below. One result table; the column "check" says what each row is.'
\echo '   counts            expected: recorded_sql equals expected_from_applied_manifest'
\echo '   MISSING           expected: no rows (an APPLIED-manifest file not recorded in _migrations)'
\echo '   UNKNOWN           expected: no rows (a recorded SQL migration in neither manifest, any number)'
\echo '   PENDING-APPLIED   expected before approval: no rows (an unapproved pending migration already recorded)'
WITH
-- BEGIN APPLIED_MANIFEST (files on origin/main at 9a55688: 106 files)
    ('001_initial_schema.sql'),
    ('002_notifications.sql'),
    ('003_ifc_processing.sql'),
    ('004_ifc_resumability.sql'),
    ('005_pin_locations.sql'),
    ('006_drawing_location.sql'),
    ('007_location_archive.sql'),
    ('008_project_building_phase.sql'),
    ('009_location_element.sql'),
    ('010_location_element_place_check.sql'),
    ('011_bim_model_provenance.sql'),
    ('012_issue_view_state.sql'),
    ('013_drawing_page_pins.sql'),
    ('014_rfis.sql'),
    ('015_submittals.sql'),
    ('016_transmittals.sql'),
    ('017_qa_inspections.sql'),
    ('018_snag_items.sql'),
    ('019_notification_project_id.sql'),
    ('020_issue_status_enum_values.sql'),
    ('021_issue_discipline_category_fields.sql'),
    ('022_issue_reminders_and_attachments.sql'),
    ('023_pending_role_approval.sql'),
    ('024_project_permission_grants.sql'),
    ('025_project_stakeholders.sql'),
    ('026_rfi_fields.sql'),
    ('027_rfi_attachments_and_branding.sql'),
    ('028_rfi_workflow.sql'),
    ('029_rfi_status_column_width.sql'),
    ('031_snag_items_location.sql'),
    ('032_snag_activities.sql'),
    ('033_report_attachment_doctype.sql'),
    ('034_internal_messages.sql'),
    ('035_rfi_notice_letters.sql'),
    ('036_chat.sql'),
    ('037_workforce_intelligence.sql'),
    ('038_workforce_reporting_lines.sql'),
    ('039_workforce_screenshots.sql'),
    ('040_workforce_scheduling.sql'),
    ('041_workforce_calendar_integrations.sql'),
    ('042_workforce_window_title_tracking.sql'),
    ('043_rfi_external_access.sql'),
    ('044_rfi_drawing_impact.sql'),
    ('045_rfi_drawing_sent_to_site.sql'),
    ('046_rfi_close_attribution.sql'),
    ('047_rfi_closed_at_by.sql'),
    ('048_issue_scheduled_reminders.sql'),
    ('049_snag_items_building_level.sql'),
    ('050_risk_graph.sql'),
    ('051_risk_engine.sql'),
    ('052_app_user_rls_enforcement.sql'),
    ('052_risk_matrix.sql'),
    ('053_rfi_submittal_transmittal_qa_snag_rls.sql'),
    ('054_progress_report_shares.sql'),
    ('055_element_zone_progress.sql'),
    ('056_api_keys_and_webhooks.sql'),
    ('057_system_bypass_guc_flag.sql'),
    ('058_rfi_approve_permission.sql'),
    ('059_snag_verify_permission.sql'),
    ('060_project_organization_members.sql'),
    ('061_self_signup.sql'),
    ('062_ai_usage_log.sql'),
    ('063_project_engineer_role.sql'),
    ('064_byo_ai.sql'),
    ('065_email_integrations.sql'),
    ('066_email_messages.sql'),
    ('067_qaqc_ncr_sor.sql'),
    ('068_pin_purpose.sql'),
    ('069_ncr_only_risk.sql'),
    ('070_rfi_subcontractor_access.sql'),
    ('071_org_category_roles.sql'),
    ('072_site_drawing_hub.sql'),
    ('073_site_drawing_sharepoint.sql'),
    ('074_site_drawing_sync_nullable_creator.sql'),
    ('075_site_drawing_import_batches.sql'),
    ('076_gis_prep_jobs.sql'),
    ('077_encrypt_calendar_tokens.sql'),
    ('078_rls_site_drawings_issue_reminders.sql'),
    ('079_document_external_shares.sql'),
    ('080_site_drawing_org_mapping.sql'),
    ('081_notification_engine.sql'),
    ('082_notification_email_deliveries.sql'),
    ('083_notification_whatsapp_deliveries.sql'),
    ('084_notification_escalation.sql'),
    ('085_personal_workspace.sql'),
    ('086_site_drawing_import_conflict_tracking.sql'),
    ('087_site_drawing_cross_source_identity.sql'),
    ('088_site_drawing_notification_mutes.sql'),
    ('089_retire_technical_director.sql'),
    ('090_clear_pre_launch_test_projects.sql'),
    ('091_clear_pre_launch_accounts.sql'),
    ('092_push_subscriptions.sql'),
    ('093_real_job_titles.sql'),
    ('094_more_job_titles.sql'),
    ('095_noc_engineer.sql'),
    ('096_senior_engineering_titles.sql'),
    ('097_client_team_titles.sql'),
    ('098_pmc_team_titles.sql'),
    ('099_ldc_team_titles.sql'),
    ('100_planning_roles_all_parties.sql'),
    ('101_supervision_and_sustainability_titles.sql'),
    ('102_structural_checker_titles.sql'),
    ('103_cost_consultant_titles.sql'),
    ('104_subcontractor_titles.sql'),
    ('105_dormant_party_titles.sql'),
    ('107_api_key_project_scopes.sql')
-- END APPLIED_MANIFEST
,
-- BEGIN PENDING_MANIFEST (files in the working tree that are not on origin/main: 1 files)
    ('106_company_registration_invites.sql')
-- END PENDING_MANIFEST
,
recorded AS (SELECT filename, applied_at FROM _migrations WHERE filename ~ '^[0-9]{3}_.*\.sql$')
SELECT 'counts' AS check, 'recorded_sql=' || (SELECT count(*) FROM recorded)
       || ' expected_from_applied_manifest=' || (SELECT count(*) FROM applied_manifest)
       || ' pending_manifest_files=' || (SELECT count(*) FROM pending_manifest) AS detail
UNION ALL
SELECT 'MISSING', a.filename FROM applied_manifest a WHERE NOT EXISTS (SELECT 1 FROM recorded r WHERE r.filename = a.filename)
UNION ALL
SELECT 'UNKNOWN', r.filename FROM recorded r
WHERE NOT EXISTS (SELECT 1 FROM applied_manifest a WHERE a.filename = r.filename)
  AND NOT EXISTS (SELECT 1 FROM pending_manifest p WHERE p.filename = r.filename)
UNION ALL
SELECT 'PENDING-APPLIED', r.filename || ' at ' || r.applied_at FROM recorded r JOIN pending_manifest p ON p.filename = r.filename
ORDER BY 1, 2;

\echo '== 3. One-time non-SQL tasks recorded (for example the pre-launch file purge)'
SELECT filename, applied_at FROM _migrations WHERE filename !~ '\.sql$' ORDER BY applied_at;

\echo '== 4. Objects of migrations 106 and 107 (expected BEFORE the 106 release: false | true | true; AFTER: true | true | true)'
SELECT to_regclass('public.company_registration_invites') IS NOT NULL AS invites_table_exists,
       to_regclass('public.api_key_projects') IS NOT NULL AS api_key_projects_exists,
       EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'api_keys' AND column_name = 'project_access') AS api_keys_project_access_exists;

ROLLBACK;
