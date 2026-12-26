# M4OS BI Phase 4.0a report: controlled production-readiness preparation

**Status: historical record of Phase 4.0a (superseded where it conflicts with Revision 4, section 13 of the plan).** Branch statements below describe the position at the time of writing; both branches are now pushed.

Date: 26 December 2026. Reference: Phase 4 plan, Revision 2. Scope: inspection, review and planning only. Nothing was pushed, deployed, provisioned or tested on any external service.

## 1. Branch, commit and working tree

1. Phase 3 branch `staging/bi-pilot-phase3`: local tip `e6272f77`. The remote tip is `e099acc6` (Phase 3 plus the KPI and brief documents). Three local commits were **not pushed at the time of writing** (they are now pushed on `staging/bi-phase4-prep`): `e35fbcbc` (Phase 4 plan, KPI count reconciliation, four added independent checks), `2f1fe913` (Revision 2) and `e6272f77` (wording). All are documents, one test script (`independent-kpis.js`) and one probe script; none changes a service.
2. New preparation branch `staging/bi-phase4-prep`, created from `e6272f77`, holding only this report and a Revision 3 corrections section in the plan. The Phase 3 branch is unchanged by it.
3. Working tree clean. The branch is 16 commits ahead of `origin/main` (`b75b0b27`), and its diff against main touches only `docs/staging`, `infrastructure/staging` and `render-staging.yaml`; `render.yaml`, migrations (127, 128 untouched; ceiling 137: highest file `137_engineering_drawing_release.sql`) and application code are unchanged.
4. The live Superset service runs commit `92999ab8` (deploy of 21:15 UTC on 25 Dec; later commits are documents only), with SQL Lab turned off by an environment variable set through the Render API.

## 2. Production not accessed

Confirmed. No production database, service, secret or log was read or changed. The only Render call in this phase was a read of the staging cron job's configuration. The only database queries were on a throwaway local PostgreSQL.

## 3. No external resource or configuration changed

Confirmed. No Render setting, environment variable, plan, allow-list or deploy; no Entra action; no push. One public web search (GitHub, standard mode) was made to establish the Superset image's pinned library version. Local files only were written (`/tmp`, the repository), and the local scratch database was started and stopped again.

## 4. Phase 3 work and evidence still outstanding

1. Three unpushed commits on the Phase 3 branch (section 1) and one on the preparation branch. The four added independent measures (rejected 6, under review 6, unknown 3, unassigned 18) were verified on the scratch copy of the synthetic data only, not on the staging database.
2. **Configuration drift:** `render-staging.yaml` still sets `BI_SQLLAB_ENABLED: "true"` while the live service has `false`. The Blueprint has auto-sync off, so nothing reverts it today, but a manual sync would re-expose SQL Lab. Needs a one-line fix in a later approved commit.
3. Dashboard screenshots are from the identical build on the scratch copy, not from the Render instance.
4. No verification yet that the update-time columns used by `bi.data_freshness` are maintained by every write path. The import-batch time is a **creation** time, not an update time, and must be labelled "latest batch created".
5. The view definitions join `site_drawing_revisions` and `drawing_release_records` without a company predicate; they depend on same-company foreign keys. The repository's own `assertProjectInCompany` guard suggests the database does not enforce that. Add a company predicate or prove the constraint before production.
6. The metadata database's connection maximum and the 256 MB staging database's connection maximum are unverified.
7. The deployed image's library versions are unconfirmed (see 6.2).

## 5. Bypass call-site inventory (production code)

Source: `grep` of `apps/api/src` excluding `*.spec.ts`, then the enclosing method for each call. **64 invocations in 30 files**: 51 of `withSystemBypass()` and 13 of `withPlatformOwner()`. (Revision 2 said "about 16" call sites; that figure was wrong, see 6.1.) Test and support files that also use the flag: 13 spec files, `test-utils/fake-db.ts`, `database/run-migrations.ts:108` (the migration runner sets the flag), and `database/database.service.ts` (the two helper definitions). `common/guards/...` and `auth/session-freshness.guard.ts` set the tenant context directly with `set_config` inside one statement; that is the tenant parameter, not the bypass, and is out of scope here.

Classes: **R** ordinary tenant-scoped access is enough; **N** no special access needed; **D** replace with a narrowly scoped security-definer function (identity or token lookup before a tenant is known); **P** genuinely cross-tenant system work needing the proposed separate privileged pool; **PO** platform-owner scope.

| # | File : line | Function | Flag | Purpose | Class |
|---|---|---|---|---|---|
| 1 | common/guards/tenancy.guard.ts:33 | canActivate | system | check company is active, on every request | **R** (`companies` policy is `id = current company`; company id already known from the token) |
| 2 | auth/socket-session.ts:56 | isSocketSessionValid | system | same company-active check for sockets | **R** |
| 3 | projects/join-link.ts:11 | joinLinkColumnsReady | system | schema column probe | **N** (catalog read) |
| 4 | health/health.controller.ts:83 | ready | system | outbox schema inspection | **N** |
| 5 | site-drawings/notifications/drawing-change-notification.service.ts:286 | outboxSchemaReady | system | schema inspection | **N** |
| 6 | auth/auth.service.ts:34 | login | system | find user by email across companies | **D** |
| 7 | auth/auth.service.ts:103 | refresh | system | find stored token by hash | **D** |
| 8 | auth/auth.service.ts:143 | getInvitation | system | invitation by token hash | **D** |
| 9 | auth/auth.service.ts:179 | acceptInvitation | system | invitation lookup | **D** (then tenant-scoped for the rest) |
| 10 | auth/auth.service.ts:222 | acceptInvitation | system | existing-user check | **D** |
| 11 | auth/auth.service.ts:247 | selfSignup | system | company by signup code | **D** |
| 12 | auth/auth.service.ts:310 | signupInfo | system | company by signup code | **D** |
| 13 | auth/auth.service.ts:355 | forgotPassword | system | user by email | **D** |
| 14 | auth/auth.service.ts:384 | resetPassword | system | reset token by hash | **D** |
| 15 | tenancy/tenancy.service.ts:49 | findBySlug | system | company by slug | **D** |
| 16 | tenancy/tenancy.service.ts:69 | register | system | create company and first user | **P** (could become a definer function) |
| 17 | rfis/rfi-external-access.service.ts:84 | validateToken | system | share token to company | **D** |
| 18 | rfis/rfi-external-access.service.ts:92 | validateToken | system | expiry and revocation | **D** |
| 19 | progress-reports/progress-reports.service.ts:243 | validateShareToken | system | token lookup | **D** |
| 20 | progress-reports/progress-reports.service.ts:247 | validateShareToken | system | expiry | **D** |
| 21 | documents/documents.service.ts:283 | validateShareToken | system | token lookup | **D** |
| 22 | documents/documents.service.ts:288 | validateShareToken | system | expiry | **D** |
| 23 | qr-links/qr-links.service.ts:178 | loadLink | system | token lookup | **D** |
| 24 | share/share-stored.service.ts:165 | publicDownload | system | share by id | **D** |
| 25 | share/share-stored.service.ts:187 | cleanup | system | hourly expiry sweep | **P** |
| 26 | meetings/meetings.service.ts:278 | loadInvitation | system | guest invitation by token hash | **D** |
| 27 | meetings/meetings.service.ts:322 | handleWebhook | system | meeting by room name | **D** |
| 28 | projects/projects.service.ts:444 | requestToJoin | system | project by join id | **D** |
| 29 | notifications/mobile-push.service.ts:102 | withSenders | system | delete a stale device token held by another company | **D** (one-purpose function) |
| 30 | common/guards/api-key-auth.guard.ts:32 | canActivate | system | key hash to company | **D** |
| 31 | cad-agents/cad-agents.service.ts:71 | enroll | system | consume code, create agent | **D** |
| 32 | cad-agents/cad-agent-auth.guard.ts:28 | canActivate | system | agent token to company | **D** |
| 33 | workforce/agent/workforce-agent.service.ts:56 | enroll | system | consume code, create device | **D** |
| 34 | workforce/agent/workforce-agent-auth.guard.ts:30 | canActivate | system | device token to company | **D** |
| 35 | cad-agents/cad-jobs.service.ts:332 | sweep | system | cross-company lease recovery (calls `cad_sweep_leases`, not a definer function today) | **P** (or make that function definer) |
| 36 | issues/issue-scheduled-reminders.service.ts:40 | handleCron | system | scan across companies | **P** |
| 37 | issues/issue-warning.service.ts:55 | handleCron | system | overdue scan | **P** |
| 38 | workspace/task-reminder.service.ts:39 | handleCron | system | reminder scan | **P** |
| 39 | notifications/notification-escalation.service.ts:56 | closeOutFinishedIssueNotifications | system | scan | **P** |
| 40 | notifications/notification-escalation.service.ts:81 | closeOutFinishedIssueNotifications | system | scan | **P** |
| 41 | workforce/screenshots/screenshots.service.ts:119 | cleanupExpiredScreenshots | system | retention settings of all companies | **P** |
| 42 | site-drawings/edar/edar-sla.service.ts:27 | runOnce | system | SLA scan | **P** |
| 43 | site-drawings/notifications/drawing-change-notification.service.ts:296 | outboxSchemaReady | system | list companies | **P** |
| 44 | site-drawings/notifications/drawing-change-notification.service.ts:303 | outboxSchemaReady | system | outbox update | **P** |
| 45 | site-drawings/notifications/drawing-change-notification.service.ts:308 | outboxSchemaReady | system | stuck-row scan | **P** |
| 46 | site-drawings/sharepoint/site-drawing-sync.service.ts:84 | handleCron | system | connections of all companies | **P** |
| 47 | platform-companies/platform-companies.service.ts:28 | list | system | platform console | **P** |
| 48 | platform-companies/platform-companies.service.ts:51 | create | system | platform console | **P** |
| 49 | platform-companies/platform-companies.service.ts:97 | setActive | system | platform console | **P** |
| 50 | platform-companies/platform-companies.service.ts:105 | regenerateCode | system | platform console | **P** |
| 51 | platform-companies/platform-companies.service.ts:116 | reinviteSuperAdmin | system | platform console | **P** |
| 52-64 | private-vault/vault.service.ts:37, 46, 67, 76, 88, 109, 147, 163, 178, 186, 189, 195, 209 | usage, browse, listFolders, createFolder, updateFolder, deleteFolder, registerFile, updateFile, downloadUrl, deleteFile (2), auditTrail, audit | **platformOwner** | the owner's private vault (three tables, policy `platform_owner_only`) | **PO** |


**Totals:** D 27, P 19, PO 13, R 2, N 3 = 64.

**Findings.**
1. Only 19 sites genuinely need cross-tenant system access, and 16 of them are scheduled or platform-console work that can run on a small separate pool. Most of the weakness is **pre-tenant identity lookup** (27 sites), a class that a handful of narrow definer functions (about 10 distinct lookups) would replace, with an `app_system` pool not needed for them at all.
2. Two sites (R) and three (N) need no special access and can be fixed first with the smallest risk.
3. The two flags are separate: `app.system_bypass` is on every row-level-security table (policy `system_bypass`, migration 057); `app.platform_owner` is on three vault tables only (migration 108) and is used only by `vault.service.ts` behind `PlatformOwnerGuard`. Remediate separately: the vault is best served by its own role (`app_platform_owner`) and pool, since vault data is not tenant data at all.
4. The cross-tenant cron work (class P) is the one place where the privileged pool is justified; where a scan only needs the list of companies, a definer function `list_company_ids()` followed by per-company `withTenant` removes even that.
5. Migrations run through the migrator, which sets the flag (`run-migrations.ts:108`); the migrator will need its own policy or role so that removing the settable flag does not break migrations.
6. Not changed: no code or database object was modified.

## 6. Corrections required to Revision 2

| # | Revision 2 statement | Correction and evidence |
|---|---|---|
| 6.1 | "about 16 production and test call sites" (B.1) | 64 production invocations in 30 files, plus about 13 spec files, the migration runner and a fake in `test-utils` (section 5). The remediation effort is therefore larger, but 29 sites need nothing more than a definer function, a tenant-scoped call or no bypass. |
| 6.2 | Entra findings from Flask-AppBuilder 5.3.1 | The local rehearsal install resolved FAB 5.3.1 because it was installed without the release constraint file. A third-party measurement (GitHub issue in another project, not ours) reports the official `apache/superset:6.1.0` image ships **FAB 5.0.2**. Superset 6.1.0 declares `flask-appbuilder>=5.0.2,<6` in the package metadata. I diffed the OAuth login functions of 5.0.2 and 5.3.1: the role, registration and sync logic that matters is **identical**; only group-sync lines differ. The fail-open finding therefore holds for both, but the version on **our** service is unconfirmed and must be read from the running image (`pip show`) before the spike. All other local findings about Superset internals should be re-confirmed in the image for the same reason. |
| 6.3 | "A user with no mapped role is logged in with the `Public` role" implied useful access | Local runtime probe (Superset 6.1.0 with FAB 5.3.1, our settings: registration on, sync at login on, `PUBLIC_ROLE_LIKE` unset): an unmapped user was logged in with role `Public` which holds **0 permissions**; of 30 REST and page routes tried with that session only `/superset/welcome/` returned 200, the rest 403 or 404. A user later mapped to the viewer role received `Public` plus `BI_Viewer`; after removal from the provider role, the next login returned to `Public` only. So the exposure is a valid session with no permissions, **provided `Public` stays empty**. It becomes real access if anyone sets `PUBLIC_ROLE_LIKE` or edits `Public`. The fail-closed override and the `BI_NoAccess` registration role remain required (defence in depth, and the objective in your D15), but the severity wording of B10 should read "session granted to every authenticated tenant user, permissions empty today". |
| 6.4 | Break-glass: "local database login retained for one administrator" | Flask-AppBuilder accepts **one** `AUTH_TYPE` at a time (OAuth or database, not both). With OAuth configured, no local password form exists. The break-glass procedure must therefore be: (a) CLI recovery through a shell on the service (`superset fab create-admin` or password reset, to verify the commands for 6.1.0) and (b) a documented switch of `AUTH_TYPE` back to database login by environment variable and redeploy, with the OAuth setting preserved. Matrix case 9 changes accordingly. |
| 6.5 | "Phase 2 created roles on staging, which suggests production can" (B.3 step 3) | Insufficient. Migration 057's own header records that the **production** database owner lacked `CREATEROLE` when checked; the staging database is a different Render instance. Role creation on production is unverified and is a prerequisite check in Render. Also note the application already uses two logins (the runtime user and the migrator, `DB_MIGRATOR_*`), so the "second pool, second credential" pattern is not new. |
| 6.6 | Authlib | Flask-AppBuilder's OAuth needs `authlib` (and a JWT library for Entra tokens). The local OAuth probe failed with `ModuleNotFoundError: authlib` until it was installed. Whether the official image includes it is unconfirmed; the Dockerfile will probably need it. |
| 6.7 | Freshness panel | Import-batch freshness is a creation time (`created_at`); relabel. Update-time maintenance is unverified. Plan text otherwise stands, and the withdrawn "last successful refresh" and `bi_refresh_log` are not reintroduced. |
| 6.8 | Views as tenant boundary | In the proposed design, the view filter on the mapped company, not row-level security, is the boundary: with `app.system_bypass` set, the base-table policy opens for the view owner, and only the view's own `company_id` predicate still restricts rows. Every joined table must therefore carry its own company predicate (see 4.5). |
| 6.9 | `render-staging.yaml` | Contains the two **staging synthetic** company ids and `BI_SQLLAB_ENABLED: "true"`. The ids are acceptable for staging only; the production Blueprint must not be derived from it. Drift described in 4.2. |
| 6.10 | Plan section 11.2 measurements | Run on a throwaway local PostgreSQL 16 with the local venv's SQLAlchemy (1.4 line) and psycopg2, not on Render staging and not with the image's library set. They support the design; they are not evidence about the deployed stack. |

## 7. Exact prerequisites for the Entra staging spike (Phase 4.0b)

1. Approval to change Render configuration (new environment variables, a redeploy of the staging Superset service) and to push a branch containing the new configuration.
2. An Entra administrator (you or IT) with rights to register an application, define **App Roles** (three: `BI_Admin`, `BI_EngineeringManager`, `BI_Viewer`), and assign users. Whether assigning **groups** to an application requires a paid Entra tier is unverified; assigning individual users does not, and is enough for a spike.
3. Redirect URI of the staging service (`https://m4os-superset.onrender.com/oauth-authorized/azure`, to verify the exact path in 6.1.0), a tenant id, a client id and a client secret; the secret is stored only as a Render secret environment variable, never in source.
4. Test identities: authorised administrator, manager, viewer; an authenticated user with no role; a user removed from a role; a disabled account; plus one account for the expiry test. Six to seven accounts.
5. Code ready (written and locally tested first, no external service): `superset_config.py` OAuth block, `BI_NoAccess` role in `roles.py`, the fail-closed security-manager override, `authlib` and the JWT dependency in the Dockerfile, reverse-proxy settings (`ENABLE_PROXY_FIX`) so the redirect is HTTPS, and a documented break-glass switch (6.4).
6. Confirmation of the running image's `flask-appbuilder`, `authlib` and `sqlalchemy` versions.
7. A written pass/fail matrix (plan 11.5) with an agreed rule that any failure of cases 4, 5, 8, 11 or 12 stops the spike.
8. Rollback: set `AUTH_TYPE` back by environment variable and redeploy; the existing viewer and admin accounts remain.

## 8. Exact prerequisites for the multi-company staging test

1. New SQL (not yet written): `bi.reader_company` mapping table, `bi.session_company()` definer function (owner `bi_owner`, fixed `search_path = pg_catalog`, `REVOKE ... FROM PUBLIC`, execute only to the readers), views rewritten to filter on it and still requiring the connection option to agree, company predicate on every joined table, a down script. Scratch evidence so far: the design behaves as intended on a local database (probe in the repo).
2. A second synthetic company already exists in staging (`syn-other-co`); a third and distinct data set is advisable so each company's counts differ.
3. Two reader logins on the staging database with different generated passwords: new secrets in the Render environment group and a change to the job and the Superset service environment (a Render configuration change: approval needed). The existing `bi_reader` stays until the test passes.
4. Provisioning code that creates two Superset Database objects, datasets and per-company viewer roles (`provision.py` currently creates one).
5. The staging job runs from the pushed branch; the branch must be pushed and the job re-run (the job's branch setting is `staging/bi-pilot-phase3`; a new branch needs a configuration change too, or the work must go on that branch).
6. The probe and isolation tests extended as in plan 11.2; pass criteria agreed.
7. Per-role connection limits above the intended concurrency, and the staging database's connection maximum known.
8. No production data; the data are synthetic.

## 9. Exact prerequisites for the load test

1. Approval to push and redeploy (the script `load_test.py` exists for 1, 4, 8 threads; the 12, 20, 30 user model with think time, browser-like parallelism and a refresh mix must be written and tested locally first).
2. A larger synthetic data set so that 20 and 30 user runs are not trivially fast, plus agreement that the staging database may be loaded.
3. Known limits: staging database connection maximum and memory; metadata database connection maximum; `bi_reader` limit (5) versus threads (4); decision on whether the test also runs a two-worker configuration (needs reader limit 10 and a service configuration change).
4. The Render metrics for the service, both databases (memory, CPU, connections), all readable through the existing integration.
5. Pass levels agreed (plan 11.3), and a statement that no capacity is claimed above the highest passing level.
6. The tests run only after the multi-company build, so that the load is measured on the final view definitions.

## 10. Dependency-ordered implementation plan with approval gates

| Stage | Content | External effect | Depends on | Gate |
|---|---|---|---|---|
| **S0** | Accept this report and Revision 3 corrections | none | none | your approval |
| **S1** | Local-only preparation on `staging/bi-phase4-prep`: Entra configuration and fail-closed override with local unit tests using simulated provider data; multi-company SQL and a local run of the full leakage matrix; load-test script; the call-site inventory as a tracked document; fix of the YAML drift as a proposed change | none (local database and local Superset only) | S0 | review of results |
| **S2** | Push the Phase 3 and preparation branches (no PR) | Git remote | S1 | explicit push approval |
| **S3** | Staging multi-company test | Render environment group, job run | S2 | explicit test approval |
| **S4** | Staging load test 8, 12, 20, 30 | Render service load; possibly a second worker | S3 | explicit approval |
| **S5** | Entra staging spike | Entra registration; Render environment and redeploy | S2; S1 code | explicit approval and an Entra administrator |
| **S6** | Bypass remediation on a platform feature branch: classes N and R first, then definer functions for class D in small batches, then the privileged pool for P, then the vault role for PO; platform tests in CI; no policy removal yet | application code and database migrations after review (separate PRs) | independent of BI; inventory (S1) | separate approval per release |
| **S7** | Render console confirmations for production (read-only, by an administrator): database plan, region, size, version, connection maximum, owner privileges (`CREATEROLE`), replica availability and price, backup and restore procedure, `log_statement` and `log_connections` settings | none to production data | S0 | decision on who performs them |
| **S8** | Production-size rehearsal on a replica or restored backup in an isolated instance (never in staging, never in the primary) | creates a database instance; the restore is itself production data access | S3, S4, S7 | explicit production-data authorisation and a sanitisation or isolation plan |
| **S9** | Production BI provisioning for the pilot company: numbered migration above 137 with down script, per-company reader, private network, secrets, monitoring | production | S3 to S8 | explicit production authorisation |
| **S10** | Wider rollout; brief enablement as a separate release; policy removal after one release cycle of S6 | production | S9 | separate approvals |

Stages S1 and S7 can run in parallel; S3 and S5 are independent of each other; S6 does not wait for BI.

## 11. Decisions that need your input before the next stage

1. **Permission to start S1** (local-only work on the preparation branch). Recommended: yes.
2. **Break-glass method** given the single-`AUTH_TYPE` limit (6.4): CLI recovery plus an environment switch (recommended), or a custom login route.
3. **Entra assignment model** for the spike: individual users (no licence dependency) or groups (to verify licence).
4. **Who performs the S7 Render console confirmations**, since I cannot and should not read production settings without your explicit authorisation.
5. **Whether S8's restore into an isolated instance counts as production-data access** and needs its own written authorisation (my reading: yes).
6. **YAML drift fix** (`BI_SQLLAB_ENABLED` to false in `render-staging.yaml`): approve including it in S1 as a proposed change.
7. **Order of S6 steps**: confirm that the platform remediation proceeds as separate PRs, starting with the classes R and N (five call sites).

Unchanged from your working directions: D1 to D4, D6, D7 (15 minutes; threshold unapproved), D8, D9, D10, D11, D12, D14, D15.
