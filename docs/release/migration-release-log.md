# Migration release log

The pre-deploy runner (`apps/api/src/database/run-migrations.ts`) executes only migration files whose number is at or
below `APPROVED_MIGRATION_CEILING` and not in `HELD_MIGRATION_NUMBERS` (both in
`apps/api/src/database/migration-selection.ts`). Raising the ceiling or emptying the hold list is a reviewed code change,
so each release below ran only in the deploy that explicitly approved it. `future-updates.registry.ts` reads the same two
constants to report which features are live.

Newest first. Add one entry here in the same change that raises the ceiling or releases a held number.

## Currently held

| No. | Migration | Why it is held |
| --- | --- | --- |
| 127 | mobile push devices | Waits for its own reviewed release (see `docs/mobile-native-push.md`). |
| 139 | OpenInbox mail intake | Kept in `pending-migrations/` and held by number, so moving the file alone can never release it. Its own release removes it from the list. Tenant policies given the empty-setting guard (see 145) on 31 Dec 2026, at the owner's request. |

## Released

| No. | Migration | Change | Release |
| --- | --- | --- | --- |
| 153 | external_module_access | Additive: one nullable JSONB column on project_organizations; four slot CHECK constraints re-created with cost_consultant. | Applies only when the owner approves the merge. |
| 152 | project_quantity_surveyor_titles | Additive: two new company_role_enum values. | With 153. |
| 128 | site_drawing_packages | Additive: two new tables with forced tenant RLS, site_drawing_package_categories and site_drawing_packages (optional name and category per upload); no existing row, column or table changed. Rollback: `docs/security/rollback/128_down.sql`. | 1 Jan 2027, owner's word ("Release migration 128"); runs in the deploy that merges this change. |
| 150 | model_delete_indexes | Additive: three indexes, on bim_element_materials, document_links and capture_element_links, so that deleting a BIM model no longer reads those tables in full for every element or material. No column or row changed. | The change that raised the ceiling to 150; runs in the deploy that merges it, so merging needs the owner's approval. |
| 151 | camera_positioning | Additive: nullable columns on locations and captures, one new table survey_registrations with RLS. Rollback in the file header. | Pending the owner's approval: merging the branch is the release. |
| 149 | nexus_disciplines | Additive: one new table with tenant RLS and one nullable column on nexus_element_stages. No existing data changed. | 31 Dec 2026, built at the owner's request; released only when the owner approves its pull request. |
| 148 | nexus_element_stages | Additive: two new tables with tenant RLS and one nullable column on nexus_measurement_rules. No existing data changed. | 31 Dec 2026, built at the owner's request; released when its pull request is merged. |
| 147 | nexus | Additive: sixteen new `nexus_*` tables with forced RLS; nothing existing changed. Rollback in the file header. | The change that raised the ceiling to 147; runs in the deploy that merges it, so merging needs the owner's approval. |
| 146 | system_scope_share_links_whatsapp | Policy only: system scope may read document_external_shares (public share links) and read and update notification_whatsapp_deliveries (delivery recovery); tenant policies unchanged, no row or column touched. | The change that raised the ceiling to 146; runs in the deploy that merges it. |
| 145 | tenant_policy_empty_guard | Policy only: the other 22 tenant_isolation policies without the empty-setting guard of migration 052 get it, as 144 did for the CAD tables; tenant scope unchanged, no row, column or function touched. | The change that raised the ceiling to 145; runs in the deploy that merges it. |
| 144 | cad_policy_empty_tenant_guard | Policy only: the tenant_isolation policies of the four CAD Agent tables (129) get the empty-setting guard of migration 052, so the CAD lease sweep and workstation token check no longer fail on a reused connection; tenant scope unchanged, no row, column or function touched. | The change that raised the ceiling to 144; runs in the deploy that merges it. |
| 141 | owner_profile | Additive: two new tables, owner_profile (one row) and owner_profile_audit (append-only), with forced RLS: owner scope for writes, system scope SELECT-only for the public read, no DELETE for the app role; nothing existing touched. | 30 Dec 2026, owner's word ("start migration"). Public route stays off until OWNER_PROFILE_PUBLIC is set. |
| 140 | website_status_and_demo_requests | Additive: four new platform-level tables with system-bypass-only RLS for the public /status page and the /demo form; nothing existing touched. | Website upgrade PR (ceiling raised to 140; 139 held by number at the same time). |
| 155 | amnex | Additive: eleven new `amnex_*` tables with row-level security; no existing table or row changed. | AMNEX Release 1 PR. Not approved until the owner approves that merge. |
| 154 | hse_titles | Additive: four new company_role_enum values (main contractor HSE titles). | AMNEX Release 1 PR. Not approved until the owner approves that merge. |
| 138 | reality_capture | Additive: captures.origin, drawings.camera_map, bim_models.building_id/level_id, capture_points.model_id, one new RLS table plan_registrations; existing evidence photos and camera plans are classified, nothing deleted or moved. | Reality Capture module PR, on the owner's word. |
| 137 | engineering_drawing_release (EDAR) | Additive: one nullable column with a CHECK on site_drawing_revisions, eight new RLS tables (review cycles, consultant comments, per-drawing actions, evidence, immutable release records, events, project settings), one system-only backfill report table, triggers that keep the M4 release status consistent on every register path, and a backfill that puts every current Site Drawing into Pending Engineering Review (A/B) or On Hold (others); no row deleted, no identity rule changed. | EDAR PR, on the owner's word. |
| 136 | bim_model_versions | Additive: six nullable columns and one partial index on bim_models, so an edited IFC model is saved as a new linked version; no existing row changed. | IFC editing PR. |
| 135 | task_updates | Additive: user_tasks status CHECK re-created with one more value 'blocked', one new RLS table user_task_updates for a delegated task's answers and status history; no existing row changed. | PR that raised the ceiling to 135, on the owner's word. |
| 134 | project_join_link | Additive: one nullable column and partial unique index on projects, one new RLS table project_join_requests; no existing data touched. | 23 Dec 2026, owner's explicit approval. |
| 133 | site_drawing_submitted_by | One CHECK constraint on site_drawings re-created so a Site Drawing may carry 'subcontractor'; NULL stays Main Contractor; no data changed. | 22 Dec 2026, owner's explicit approval. |
| 132 | documents_hub_import_scope | Additive: four columns, two CHECKs and one composite key on site_drawing_import_batches, so a ZIP import fills one category with its contractor; existing batches default to Site Drawings. | PR that raised the ceiling to 132. |
| 131 | projects_documents_hub | Additive: one new RLS table project_contractors linked to project settings, three columns on site_drawings with CHECKs and a composite foreign key, one nullable column on site_drawing_revisions, the drawing-number trigger extended to the new categories with Site Drawings behaviour unchanged, the Site Drawings unique index rebuilt as partial with the same "skip on legacy duplicates" safety, one new unique index; no existing row rewritten. | Projects Documents Hub Phase 1 PR, on the owner's approval. |
| 142 | request_approval_routing | Data: the IT chain becomes Engineering Manager then Operations Manager, the first leave step becomes the Direct Manager, and pending requests are re-routed. Approved, rejected and closed requests are untouched. | 31 Dec 2026, owner's word ("Merge"). |
| 143 | rfi_consumed_and_combined_letters | Additive: four consumed time and cost columns on rfis; additional_rfi_ids on rfi_notice_letters. | 31 Dec 2026, owner's word ("Merge"). |
| 130 | workforce_agent_enrollment | Additive: one new RLS table for single-use Workforce Agent enrollment codes, two nullable columns on devices, one defaulted column on workforce_privacy_settings. | Workforce capture fix, on the owner's approval. |
| 129 | cad_agents | Additive: four new RLS tables, two enums, three functions for the M4OS CAD Agent queue; nothing existing touched. 127 and 128 were added to the hold list so this release ran 129 alone. | 20 Dec 2026, owner's approval. |
| 126 | meetings project room | Additive: one defaulted column and one partial unique index on meetings. | 17 Dec 2026. |
| 125 | meetings | Additive: three new tables with row-level security (Communication & Meetings). | 17 Dec 2026. |
| 124 | task_delegation | Additive: nullable user_tasks.assigned_by. | 16 Dec 2026 (pilot). |
| 123 | arch_bim_coordinator_mech_general | Additive: three new company_role_enum values. | 16 Dec 2026 (pilot). |
| 122 | supervision_consultant_slot | Four CHECK constraints re-created with one more value. | 16 Dec 2026 (pilot). |
| 121 | technical_coordinator | Additive: one new company_role_enum value. | 14 Dec 2026 (pilot day). |
| 117-120 | | Reviewed and released with 121-126. | |
| 116 | mail_centre_accounts | Additive: one new table mail_accounts with RLS; the Mail Centre stays off behind MAIL_CENTRE_ENABLED. | 11 Dec 2026, owner's approval. |
| 115 | drawing_change_notifications | Additive: five new RLS tables, nullable columns on notifications and notification_whatsapp_deliveries, a widened status check. | 10 Dec 2026, owner's explicit approval (PR #250 code already live needed it). |
| 114 | site_drawing_number_uniqueness | Additive: function, trigger, unique index only when no legacy duplicates exist; no data changed. | 10 Dec 2026, with 115. |
| 113 | share_transfers | Additive: one new table for M4OS Share stored transfers, standard tenant RLS. | See `m4os-share.md`. |
| 112 | sticky_notes | Additive: four nullable or defaulted columns on user_tasks. | |
| 111 | today_reminders_sent | Additive: one new table. | |
| 110 | today_board_deferrals | Additive. | 5 Dec 2026, owner's explicit approval. |
| 109 | caldav_calendar_provider | Additive. | 5 Dec 2026, owner's explicit approval. |
| 108 | engineering_library_and_private_vault | Additive: six new tables, no existing data touched. | 3 Dec 2026 (see `engineering-library-and-private-vault.md`). |
| 107 | api_key_project_scopes | | Applied 3 Dec 2026. |
| 106 | company_registration_invites | | Released separately after 107, under its own approval. |
