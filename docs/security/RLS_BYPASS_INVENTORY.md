# RLS bypass inventory and remediation design

Status: design only (Phase 4, S1, local). No application code, policy or migration was changed. Date: 26 December 2026. Branch `staging/bi-phase4-prep`.

## 1. Purpose and method

Any database session can currently set the custom settings `app.system_bypass` and `app.platform_owner`, so any session that can run SQL can switch row-level security off. This document lists every production code path that does so deliberately, classifies each, and sets the order in which they are removed. Removing the settable flag is the end goal; it is only safe once every legitimate caller has another route.

The count was made on the TypeScript syntax tree of `apps/api/src` (spec files excluded), not by text search. Text search gives 78 matches because comments and documentation mention the calls. The syntax tree gives exactly **64 invocations in 30 files: 51 `withSystemBypass()` and 13 `withPlatformOwner()`**. Classes: D 27, P 19, PO 13, R 2, N 3.

Class meanings: R, ordinary tenant-scoped access is enough. N, no special access is needed (catalog reads). D, a narrow lookup made before the tenant is known (identity, token, code). P, genuine cross-tenant system work. PO, the private vault, which is protected by a separate flag (`platform_owner_only` policy, migration 108).

Corrections to the Phase 4.0a table, found by the syntax tree: `health.controller.ts:83` is `checkNotificationOutbox`; `mobile-push.service.ts:102` is `register`; `issue-scheduled-reminders.service.ts:40` is `fireDueReminders`; `issue-warning.service.ts:55` is `checkOverdueIssues`; `task-reminder.service.ts:39` is `fireDueReminders`; `notification-escalation.service.ts:81` is `escalateOverdue`; `drawing-change-notification.service.ts:286` is `outboxSchemaReady` and lines 296, 303 and 308 are `sweepAll`; `site-drawing-sync.service.ts:84` is `syncAllActiveConnections`. The 4.0a table also omitted the 13 vault rows (all PO), which are included below. Line numbers and flags of all 51 system rows matched.

## 2. Complete inventory (64 invocations)

| # | File : line (under apps/api/src) | Class.method | Flag | Purpose | Class |
|---|---|---|---|---|---|
| 1 | common/guards/api-key-auth.guard.ts:32 | ApiKeyAuthGuard.canActivate | system | system | D |
| 2 | common/guards/tenancy.guard.ts:33 | TenancyGuard.canActivate | system | system | R |
| 3 | modules/auth/auth.service.ts:34 | AuthService.login | system | system | D |
| 4 | modules/auth/auth.service.ts:103 | AuthService.refresh | system | system | D |
| 5 | modules/auth/auth.service.ts:143 | AuthService.getInvitation | system | system | D |
| 6 | modules/auth/auth.service.ts:179 | AuthService.acceptInvitation | system | system | D |
| 7 | modules/auth/auth.service.ts:222 | AuthService.acceptInvitation | system | system | D |
| 8 | modules/auth/auth.service.ts:247 | AuthService.selfSignup | system | system | D |
| 9 | modules/auth/auth.service.ts:310 | AuthService.signupInfo | system | system | D |
| 10 | modules/auth/auth.service.ts:355 | AuthService.forgotPassword | system | system | D |
| 11 | modules/auth/auth.service.ts:384 | AuthService.resetPassword | system | system | D |
| 12 | modules/auth/socket-session.ts:56 | isSocketSessionValid | system | system | R |
| 13 | modules/cad-agents/cad-agent-auth.guard.ts:28 | CadAgentAuthGuard.canActivate | system | system | D |
| 14 | modules/cad-agents/cad-agents.service.ts:71 | CadAgentsService.enroll | system | system | D |
| 15 | modules/cad-agents/cad-jobs.service.ts:332 | CadJobsService.sweep | system | system | P |
| 16 | modules/documents/documents.service.ts:283 | DocumentsService.validateShareToken | system | system | D |
| 17 | modules/documents/documents.service.ts:288 | DocumentsService.validateShareToken | system | system | D |
| 18 | modules/health/health.controller.ts:83 | HealthController.checkNotificationOutbox | system | system | N |
| 19 | modules/issues/issue-scheduled-reminders.service.ts:40 | IssueScheduledRemindersService.fireDueReminders | system | system | P |
| 20 | modules/issues/issue-warning.service.ts:55 | IssueWarningService.checkOverdueIssues | system | system | P |
| 21 | modules/meetings/meetings.service.ts:278 | MeetingsService.loadInvitation | system | system | D |
| 22 | modules/meetings/meetings.service.ts:322 | MeetingsService.handleWebhook | system | system | D |
| 23 | modules/notifications/mobile-push.service.ts:102 | MobilePushService.register | system | system | D |
| 24 | modules/notifications/notification-escalation.service.ts:56 | NotificationEscalationService.closeOutFinishedIssueNotifications | system | system | P |
| 25 | modules/notifications/notification-escalation.service.ts:81 | NotificationEscalationService.escalateOverdue | system | system | P |
| 26 | modules/platform-companies/platform-companies.service.ts:28 | PlatformCompaniesService.list | system | system | P |
| 27 | modules/platform-companies/platform-companies.service.ts:51 | PlatformCompaniesService.create | system | system | P |
| 28 | modules/platform-companies/platform-companies.service.ts:97 | PlatformCompaniesService.setActive | system | system | P |
| 29 | modules/platform-companies/platform-companies.service.ts:105 | PlatformCompaniesService.regenerateCode | system | system | P |
| 30 | modules/platform-companies/platform-companies.service.ts:116 | PlatformCompaniesService.reinviteSuperAdmin | system | system | P |
| 31 | modules/private-vault/vault.service.ts:37 | VaultService.usage | owner | private vault operation behind PlatformOwnerGuard | PO |
| 32 | modules/private-vault/vault.service.ts:46 | VaultService.browse | owner | private vault operation behind PlatformOwnerGuard | PO |
| 33 | modules/private-vault/vault.service.ts:67 | VaultService.listFolders | owner | private vault operation behind PlatformOwnerGuard | PO |
| 34 | modules/private-vault/vault.service.ts:76 | VaultService.createFolder | owner | private vault operation behind PlatformOwnerGuard | PO |
| 35 | modules/private-vault/vault.service.ts:88 | VaultService.updateFolder | owner | private vault operation behind PlatformOwnerGuard | PO |
| 36 | modules/private-vault/vault.service.ts:109 | VaultService.deleteFolder | owner | private vault operation behind PlatformOwnerGuard | PO |
| 37 | modules/private-vault/vault.service.ts:147 | VaultService.registerFile | owner | private vault operation behind PlatformOwnerGuard | PO |
| 38 | modules/private-vault/vault.service.ts:163 | VaultService.updateFile | owner | private vault operation behind PlatformOwnerGuard | PO |
| 39 | modules/private-vault/vault.service.ts:178 | VaultService.downloadUrl | owner | private vault operation behind PlatformOwnerGuard | PO |
| 40 | modules/private-vault/vault.service.ts:186 | VaultService.deleteFile | owner | private vault operation behind PlatformOwnerGuard | PO |
| 41 | modules/private-vault/vault.service.ts:189 | VaultService.deleteFile | owner | private vault operation behind PlatformOwnerGuard | PO |
| 42 | modules/private-vault/vault.service.ts:195 | VaultService.auditTrail | owner | private vault operation behind PlatformOwnerGuard | PO |
| 43 | modules/private-vault/vault.service.ts:209 | VaultService.audit | owner | private vault operation behind PlatformOwnerGuard | PO |
| 44 | modules/progress-reports/progress-reports.service.ts:243 | ProgressReportsService.validateShareToken | system | system | D |
| 45 | modules/progress-reports/progress-reports.service.ts:247 | ProgressReportsService.validateShareToken | system | system | D |
| 46 | modules/projects/join-link.ts:11 | joinLinkColumnsReady | system | system | N |
| 47 | modules/projects/projects.service.ts:444 | ProjectsService.requestToJoin | system | system | D |
| 48 | modules/qr-links/qr-links.service.ts:178 | QrLinksService.loadLink | system | system | D |
| 49 | modules/rfis/rfi-external-access.service.ts:84 | RfiExternalAccessService.validateToken | system | system | D |
| 50 | modules/rfis/rfi-external-access.service.ts:92 | RfiExternalAccessService.validateToken | system | system | D |
| 51 | modules/share/share-stored.service.ts:165 | ShareStoredService.publicDownload | system | system | D |
| 52 | modules/share/share-stored.service.ts:187 | ShareStoredService.cleanup | system | system | P |
| 53 | modules/site-drawings/edar/edar-sla.service.ts:27 | EdarSlaService.runOnce | system | system | P |
| 54 | modules/site-drawings/notifications/drawing-change-notification.service.ts:286 | DrawingChangeNotificationService.outboxSchemaReady | system | system | N |
| 55 | modules/site-drawings/notifications/drawing-change-notification.service.ts:296 | DrawingChangeNotificationService.sweepAll | system | system | P |
| 56 | modules/site-drawings/notifications/drawing-change-notification.service.ts:303 | DrawingChangeNotificationService.sweepAll | system | system | P |
| 57 | modules/site-drawings/notifications/drawing-change-notification.service.ts:308 | DrawingChangeNotificationService.sweepAll | system | system | P |
| 58 | modules/site-drawings/sharepoint/site-drawing-sync.service.ts:84 | SiteDrawingSyncService.syncAllActiveConnections | system | system | P |
| 59 | modules/tenancy/tenancy.service.ts:49 | TenancyService.findBySlug | system | system | D |
| 60 | modules/tenancy/tenancy.service.ts:69 | TenancyService.register | system | system | P |
| 61 | modules/workforce/agent/workforce-agent-auth.guard.ts:30 | WorkforceAgentAuthGuard.canActivate | system | system | D |
| 62 | modules/workforce/agent/workforce-agent.service.ts:56 | WorkforceAgentService.enroll | system | system | D |
| 63 | modules/workforce/screenshots/screenshots.service.ts:119 | ScreenshotsService.cleanupExpiredScreenshots | system | system | P |
| 64 | modules/workspace/task-reminder.service.ts:39 | TaskReminderService.fireDueReminders | system | system | P |

## 3. Remediation sequence

Each item is a separate pull request and release, reviewed on its own, and none is bundled with the BI work. Order:

1. **Workstream 1: the 2 R and 3 N sites.** Smallest risk, no database change.
2. **Workstream 2: the 27 D lookups**, by narrow security-definer functions.
3. **Workstream 3: the 19 P operations**, on a separate pool and role.
4. **Workstream 4: the 13 PO vault operations**, on their own role and pool.
5. **Final step, only after 1 to 4 are live and observed:** policy change so that setting the flags in an ordinary session no longer has effect. Not designed for execution here and not authorised.

## 4. Workstream 1: exact code changes (R and N)

R sites. Both run `SELECT id FROM companies WHERE id = $1 AND is_active = true`. The `companies` policy is `id = current_setting('app.current_company_id')` with the empty-string guard (migration 052), and the company id is already known from the verified token. Therefore:

1. `common/guards/tenancy.guard.ts:33` (`TenancyGuard.canActivate`): replace `db.withSystemBypass(sql => ...)` with `db.withTenant(companyId, sql => ...)`.
2. `modules/auth/socket-session.ts:56` (`isSocketSessionValid`): same replacement.

N sites. `inspectDrawingOutboxSchema(sql)` and the join-link probe read only `pg_class`, `information_schema` and `pg_index`, which are not subject to row-level security. Replace with `db.withTransaction(...)`, which sets no context:

3. `modules/projects/join-link.ts:11` (`joinLinkColumnsReady`).
4. `modules/health/health.controller.ts:83` (`checkNotificationOutbox`).
5. `modules/site-drawings/notifications/drawing-change-notification.service.ts:286` (`outboxSchemaReady`).

Specs that mock `withSystemBypass` and must be updated in the same pull request: `common/guards/tenancy-and-pending.guard.spec.ts` (lines 26 to 52), `modules/auth/socket-session.spec.ts:7`, `modules/health/health.controller.spec.ts:24`, `modules/projects/join-link.spec.ts:10`, `modules/site-drawings/notifications/drawing-outbox-schema.db.spec.ts` (lines 27 to 32, 93, 148) and `drawing-change-notifications.db.spec.ts:37`. Each must mock `withTenant` or `withTransaction` and assert that `withSystemBypass` is not called.

Risk: the tenancy guard runs on every request, so the change needs the full API test suite and a staging soak before release. Rollback is a code revert; no data change.

## 5. Workstream 2: the 27 narrow lookups (plan)

Approach: one security-definer function per distinct lookup, owned by a dedicated no-login role, `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`, `EXECUTE` granted only to the application role. Each returns only the columns the caller needs, for exactly one key (hash, token, code, email), never a list. About ten distinct lookups cover the 27 sites:

1. User by email (login, forgot-password): id, company id, password hash, active flags, company active flag.
2. Refresh token by hash, with its user.
3. Invitation by token (read, accept, existing check), plus the accept update.
4. Company by signup code (self-signup, signup info) and by slug.
5. Password reset token to user.
6. External share tokens: document, progress report, RFI access, QR link, share transfer (read and the "why did it fail" re-read).
7. Credentials of machine clients: API key by hash, CAD agent by token hash, workforce device by token.
8. One-time enrolment codes (CAD agent, workforce agent): consume atomically and return the company.
9. Meeting invitation by token hash; meeting by room name (webhook).
10. Project by join code; mobile push token cleanup across companies.

Rules: after the lookup returns the company id, all further work uses `withTenant`. Functions that update (invitation accept, enrolment consume, push cleanup) are separate from read functions and each does one update. Functions must be tested for cross-company leakage and for being unusable with a list-style argument. Migrations for the functions need a number beyond 137, which is **not authorised** and needs separate approval.

## 6. Workstream 3: the 19 cross-tenant operations (design)

Role `app_system`: login role, `NOSUPERUSER`, `NOCREATEROLE`, with a policy that grants it access to the row-level-security tables through a **role-based** permissive policy (`USING (pg_has_role(current_user, 'app_system', 'member'))`) instead of a settable flag. Separate connection pool, small (2 to 3 connections), used only by scheduled jobs and the platform console, with `statement_timeout` and `idle_in_transaction_session_timeout`. Where a job only needs the list of companies, prefer a definer function `list_company_ids()` followed by `withTenant` per company, which removes the privileged pool from that job entirely. Each of the 19 sites is moved to one of the two forms; the remaining ones are the genuine cross-tenant writes (escalation, digest, sync, SLA, platform company admin). Requires new migrations beyond 137: not authorised.

## 7. Workstream 4: the 13 vault operations (design)

Role `app_platform_owner`, separate from `app_system`, with its own small pool and credentials held only by the vault service, so a compromise of the ordinary pool or the system pool does not reach the vault. The `platform_owner_only` policy (migration 108) is changed from the settable flag to role membership. `PlatformOwnerGuard` stays in the application as the first check; the database role is the second. All 13 sites are in `vault.service.ts`; every one changes only the pool it uses. Audit rows written by the vault stay in the vault audit table.

## 8. Migration runner

The runner (`run-migrations.ts:108`) sets the bypass flag so that migrations can touch row-level-security tables. Once the flag is removed it will need its own identity. Required privileges: `CREATE` on the schema, ownership of or membership in the owner role of all application tables (to alter policies), `BYPASSRLS` only if the policy design does not give it a role-based branch; a dedicated `app_migrator` login with those rights, used only by the migration job and not by the running services, with credentials not present in the web or worker environment. Migration policy: migrations 127 and 128 stay untouched; the ceiling is 137; any new migration number needs separate written authorisation; no migration is run against a shared database without authorisation.

## 9. Not done in S1

No call site, policy, role, function or migration was created or changed. This is a design and inventory only.
