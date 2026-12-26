# M4OS BI: Phase 4 production-readiness plan

Date: 26 December 2026. Status: planning document only. Nothing in this plan has been built, scheduled or deployed, and production was not accessed to write it. Every item marked "to verify" rests on vendor behaviour that must be confirmed in a staging spike before it is relied on.

Sizing assumption: M4OS has about 100 internal users; the BI audience is expected to be a subset (engineering managers, directors, BIM leads), so the plan targets about 20 concurrent BI users at peak and 100 named accounts at most. Nothing here needs Redis, Celery, a second Superset instance or a cluster.

## 1. Current architecture and completed work

1. **Data path.** Superset 6.1.0 (Docker web service) connects as `bi_reader` to PostgreSQL. `bi_reader` can only SELECT from five views in schema `bi` (drawing register, RFIs and issues, import activity, projects, data freshness). The views are owned by `bi_owner` (NOLOGIN), are `security_barrier`, and are hard-pinned to one company id. Base-table row-level security still applies to `bi_owner`, so the connection also carries the option `app.current_company_id`.
2. **Hardening in place.** 15 s statement timeout, connection limit 5, read-only transactions, SQL Lab off, uploads off, DML off, viewer role without write permissions, 5-minute file cache, Talisman, CSRF, rate limiting, no self-registration.
3. **Verified on staging.** Database matrix 74 of 74; Phase 3 checks 17 of 17; isolation through the real Superset connection 54 of 54 (51 of 51 with SQL Lab off); 22 of 22 dashboard tiles equal independent SQL; load test at 1, 4 and 8 users without errors.
4. **Dashboards.** 01 Executive Engineering Overview, 02 Drawing Register Analytics, 03 RFI and Issues Management, 04 Document Import and System Activity. No personal assignee names, filenames, contents or error messages.
5. **Documents.** KPI specification (with the corrected count reconciliation), morning brief design, Phase 2 and Phase 3 reports.
6. **Count reconciliation (item 2 of your instruction).** 22 distinct tiles (26 placements, four tiles appear twice); 30 saved metrics = 22 tile metrics + 5 chart-only supporting metrics + 3 unused. The "23rd" value in the report was Open items (29), a chart measure, not a tile. Four supporting measures lacked an independent query; they have one now (script changed locally, committed locally, not pushed). No dashboard metric was changed. Details: `BI_KPI_SPECIFICATION.md` section 5.

## 2. Outstanding production blockers

| # | Blocker | Severity | Workstream |
|---|---|---|---|
| B1 | Superset URL is public with only username and password; no MFA | High | A |
| B2 | One shared viewer account: no per-person audit or revocation | High | A |
| B3 | `app.system_bypass` and `app.platform_owner` can be set by any session that can run SQL | High, platform-wide | B |
| B4 | Company id is hard-pinned inside the view definitions and a deployment variable; not usable for more than one company or any real company without editing SQL | High | B, C |
| B5 | Production company mapping, dedicated production BI identity and private network path do not exist | High | C |
| B6 | No production-size data or timing evidence; queries run on the live primary | Medium | D, F |
| B7 | No monitoring or alerting on BI; no restore drill | Medium | C |
| B8 | Freshness depends on a 5-minute cache and manual refresh; no explicit "last successful refresh" for the user | Medium | E |
| B9 | Superset concurrency is limited to 4 simultaneous queries (no connection pooling in Superset's data connections) | Low at 20 users | D |

## 3. Proposed technical solutions

### A. Authentication and access control

1. **SSO.** Superset uses Flask-AppBuilder, which supports OAuth/OIDC providers and LDAP (to verify against 6.1.0 in a staging spike). M4 already runs Microsoft 365, so the recommended provider is **Microsoft Entra ID via OAuth/OIDC**. Alternatives: Google Workspace OAuth if staff use Google accounts; Keycloak only if M4 wants to host its own (not justified).
2. **MFA.** Superset has no MFA of its own. MFA is inherited from the identity provider: enforce it for the Superset application in Entra (Conditional Access, or security defaults if the tenant has no paid policies). Local passwords are then disabled for everyone except one break-glass administrator whose password is stored in the password vault and used only if SSO fails.
3. **Per-user accounts.** Retire `m4os_bi_viewer`. Accounts are created on first SSO login (`AUTH_USER_REGISTRATION`) with role assignment from IdP group membership (`AUTH_ROLES_MAPPING`, `AUTH_ROLES_SYNC_AT_LOGIN`, to verify). A user in no mapped group receives no role and sees nothing.
4. **Roles.**
   1. `BI_Admin`: two people at most (you and one deputy). Can edit datasets and dashboards, never uses SQL Lab on production.
   2. `BI_EngineeringManager`: read-only on the four dashboards, may use dashboard filters and export of the visible chart as an image or CSV only if you approve (decision D6); no dataset, chart or dashboard editing.
   3. `BI_Viewer`: the current Phase 3 viewer role: read-only, no export.
5. **Audit logging.** Superset's own action log (table `logs`) records logins, dashboard views and chart queries per user; add retention of 12 months and a monthly export to a restricted folder. The database side already logs bi_reader connections if `log_connections` is enabled (to verify on Render). Entra sign-in logs give the identity-side record.
6. **Revocation.** Disabling the Entra account or removing the group stops new logins at once. Existing Superset sessions are shortened to 8 hours (`PERMANENT_SESSION_LIFETIME`), and a documented admin action marks the Superset user inactive for immediate effect.
7. **IP and network restrictions.** In order of preference: (1) put Superset behind Cloudflare Access (M4 already has Cloudflare; the free tier covers 50 users, so verify current pricing for 100), which adds identity-aware access without touching Superset; (2) a Render IP allow-list on the service if the office egress addresses are fixed (to verify; fragile for mobile users); (3) nothing public: reach Superset only over a private tunnel. Recommendation: SSO with MFA first, Cloudflare Access as the second layer only if the Entra route alone is judged insufficient.
8. **Least disruptive route.** SSO is a configuration change to `superset_config.py` plus an Entra app registration. Dashboards, datasets and the database connection are untouched. Roll-out: staging spike, then pilot group of three users, then the managers' group.

### B. Tenant isolation and the `app.system_bypass` weakness

1. **Why an ordinary session can set it.** A custom GUC ("app.*") needs no privilege to set (migration 057 says so explicitly, chosen because Render's managed Postgres did not grant the owner CREATEROLE at the time). The permissive RLS policy `system_bypass` makes rows visible whenever `current_setting('app.system_bypass')` is `'true'`. The runtime database role is the same for every request, so any code path that can run an arbitrary statement under that role (SQL injection, a compromised dependency, a mistaken raw query) can switch off tenant isolation for that transaction. `withSystemBypass()` (about 16 production and test call sites found by search) is therefore a convention, not an enforced boundary. The private vault flag `app.platform_owner` (migration 108) has the same property.
2. **Effect on isolation elsewhere in M4OS.** Every FORCED-RLS tenant table has the bypass policy, so the whole platform's isolation depends on application code never running attacker-influenced SQL. The BI role is not affected today, because `bi_reader` can only SELECT five views, but any future BI or reporting role that can run free SQL would inherit the weakness.
3. **Remediation, recommended sequence** (all changes need your approval and a release plan; none is made in this phase):
   1. **Step 1, inventory (no behaviour change).** List every `withSystemBypass` and `withPlatformOwner` caller; classify as legitimate (login, invitation acceptance, webhooks, cron, onboarding) or replaceable by `withTenant`.
   2. **Step 2, interim hardening.** Replace the literal `'true'` test with a secret comparison: the policy calls a `SECURITY DEFINER` function that compares `current_setting('app.system_bypass')` with a random token held in a table only the owner can read, and the backend sets the token from an environment secret. A SQL-injection attacker who cannot read the secret cannot set a valid value. Cheap, additive, reversible, but still one shared secret.
   3. **Step 3, the proper fix: a separate database role.** Create a role `app_system` (LOGIN, not BYPASSRLS, since managed Postgres will not grant that) and add a policy `TO app_system USING (true)` on each bypass-enabled table. `withSystemBypass()` then uses a second, small connection pool logged in as `app_system` with its own credential. The ordinary runtime role has no bypass path at all, so injected SQL cannot escalate. Same design for the platform owner. To verify: that roles can be created on the production database (Phase 2 created `bi_owner` and `bi_reader` on staging, which suggests yes).
   4. **Step 4, retire the GUC policies** once Step 3 has run in production for a release cycle, and add a CI test that fails if a policy mentions the old flag.
4. **BI tenant selection in a multi-company deployment.**
   1. One database login per company: `bi_reader_<companyslug>`. A mapping table `bi.reader_company(role_name, company_id)` is owned by `bi_owner` and not readable by the readers.
   2. Views no longer contain a company id. Each view filters on `company_id = bi.session_company()`, a `SECURITY DEFINER` function that returns the company mapped to `session_user`. The connection option `app.current_company_id` is still set (so existing base-table RLS passes) and the view additionally requires it to equal `bi.session_company()`; changing the option can therefore only reduce rows to zero, never reach another company.
   3. In Superset there is one Database object per company, each with its own login, and datasets and roles are bound per company. Dashboards are copied per company from one template by the provisioning script.
5. **Establishing and verifying company context.** The company id is chosen by an administrator in the provisioning step (from a production company slug, resolved by lookup, never typed into a file), stored in the mapping table and in a Render secret. A startup test inside the deployment reads one row count per view as each reader and compares it with an owner-side count, and fails the deploy on any difference.
6. **Preventing viewers from changing tenant context.** Viewers never receive database credentials. Superset has SQL Lab off, Jinja templating off, custom SQL and virtual datasets blocked for non-admins, and uploads off, so a viewer cannot send a statement. The connection option is part of the stored Database object, which only `BI_Admin` can edit. The production reader role has no right to `SET ROLE` and no membership in other roles.
7. **Testing for cross-company leakage.** Extend the existing matrix: two synthetic companies each with its own reader; each reader must see only its own rows through every view; attempts to set `app.current_company_id`, `app.system_bypass`, `app.platform_owner` and to `SET ROLE` must return nothing or error; DML and DDL refused; run the same checks through Superset's REST API as admin and viewer; run them in CI on every change to the views. Add a negative test that the retired flag no longer grants rows after Step 4.

### C. Production BI architecture

1. **Identity.** `bi_owner` (NOLOGIN), one `bi_reader_<slug>` per company, one `bi_admin_provision` (used only by the provisioning job, removed afterwards). No shared identity with the application runtime role.
2. **Least privilege.** Readers: SELECT on the five views only, no schema CREATE, no default privileges on future objects, `CONNECTION LIMIT`, `statement_timeout`, `idle_in_transaction_session_timeout`, read-only transactions. `bi_owner`: SELECT only on the base tables the views need and no privilege on `users` (already done in Phase 3).
3. **Views and company mapping.** As in B4: views without a company id; mapping table; function `bi.session_company()`. Production company ids are resolved from the company slug at provisioning time and never appear in the repository, in `render.yaml`, in the Blueprint or in a Docker image; they live in Render secrets and in the database mapping table only. The existing hard-pinned staging views remain staging-only and are not promoted.
4. **Delivery of SQL.** Production views ship as a normal numbered migration (above the current ceiling of 137, so this is decision D4), with a matching tested down script.
5. **Private networking.** Superset and the production database in the same Render region, connected on the internal address; database allow-list stays empty for the internet; Superset's own metadata database also internal. The BI service must live in the production region of the primary (staging is Oregon; confirm where production runs).
6. **Credentials.** Generated by Render into an environment group, never printed or committed; separate secrets for each reader, the Superset secret key and the break-glass admin. Rotation every 90 days and immediately after any suspected exposure: change the database password, update the group, redeploy Superset (about 5 minutes). A rotation runbook and a calendar entry belong in Phase 4.3.
7. **Limits.** Reader: connection limit 10, statement timeout 15 s (20 s for the executive page only if measured necessary), row limit 5,000 in Superset, query result cache 15 minutes (see D).
8. **Backup and recovery.** The BI layer holds no data of its own except Superset's metadata (dashboards, users). Nightly `pg_dump` of the metadata database to private storage is enough, and provisioning is idempotent, so a lost Superset is rebuilt from the repository in minutes. Recovery drill: delete the staging Superset database and rebuild from scripts once, time it, record it. Production data backups remain the application's existing arrangement.
9. **Monitoring and alerting.** Render service alerts (memory above 80 percent, restarts, failed deploys) to email; a daily check (the morning brief job, once enabled) that dashboard queries return within limits; alert on `bi_reader` connection count near the limit and on any statement-timeout cancellations; weekly review of the Superset action log for failed logins.

### D. Performance and scalability

Baseline (Render, synthetic data, uncached, 44 charts): 1 user 485 ms average per chart (p95 783 ms); 4 users 1,114 ms (p95 1,711 ms); 8 users 2,549 ms (p95 3,737 ms). Cached calls about 80 ms. Superset memory 250 MB idle, 426 MB peak of 2 GB. Staging database never above 94 MB or 3 connections. Throughput is capped by 4 threads, not by the database.

Recommended targets for about 100 internal users:

| Measure | Target | Basis |
|---|---|---|
| Concurrent BI users | 20 design point, 30 tolerated | 100 staff, managers only, mostly reading cached pages |
| Chart response, cached | under 300 ms | measured 80 ms |
| Chart response, uncached | p95 under 3 s at 8 users | measured 3.7 s: needs the optimisation below |
| Dashboard full load | under 5 s cached, under 10 s cold | 10 to 15 charts per dashboard |
| Cache duration | 15 minutes for tiles and charts, labelled with the query time; manual refresh button stays | data changes by the hour, not by the second |
| Reader connections | limit 10; expected peak 4 to 8 | 2 gunicorn workers x 4 threads |
| Superset memory | alert at 1.5 GB of 2 GB; current Standard plan is enough | 426 MB peak |

Order of work, cheapest first (infrastructure last):
1. **Measure on production-sized data** in the replica or restored copy (workstream F). Do not tune against 36 synthetic drawings.
2. **Query shape.** Collapse the 4 to 5 near-identical tile queries on a dashboard into fewer chart calls, drop unused columns, and check each view with `EXPLAIN (ANALYZE)` for sequential scans on `company_id`, `project_id`, `status`, `deadline` and `due_date`; add indexes only where a plan proves it (decision D8, as indexes are production migrations).
3. **Cache before servers.** 15-minute cache, dashboard cache warm-up after each deploy (the existing load script does it), asynchronous loading is not needed.
4. **Pre-aggregation.** If a view is slow at production volume, add one materialised view per heavy dashboard refreshed by the existing Nest scheduler (no new worker), which also provides the explicit "last successful refresh" time.
5. **Then capacity.** Go to 2 gunicorn workers on the same Standard plan (memory allows it). A larger plan or a second instance, and Redis for a shared cache, only if measured p95 misses the target after steps 1 to 4. Not recommended now.

### E. Data freshness and morning brief (implementation design, not built)

Reviewed `MORNING_BRIEF_DESIGN.md`; it stands, with these decisions added.
1. **Schedule.** `@Cron('30 6 * * *', { timeZone: 'Asia/Dubai' })` in a new `engineering-brief` module, using the scheduler already registered in `app.module.ts`. It only enqueues; the Bull processor builds and sends.
2. **Recipient and channel.** One address, supplied by `ENGINEERING_BRIEF_RECIPIENT`; the code rejects a list or a missing value. Email only, through the existing `EmailService` (SMTP). No WhatsApp code path.
3. **Off by default.** `ENGINEERING_BRIEF_ENABLED` defaults to false. When false the cron registers nothing and logs one line at startup. Enabling is a separate release and a separate approval.
4. **Freshness.** A small table `bi_refresh_log(company_id, dataset, started_at, finished_at, status, row_count)` is written by every refresh run (the materialised-view refresh, or a lightweight check query when no materialised view exists). The brief prints "Last successful refresh: <Dubai time> (n hours ago)" taken from the newest `status = 'ok'` row.
5. **Stale-data warning.** If the last successful refresh is older than 26 hours, or no row exists, the subject starts with "[STALE DATA]" and the first line of the body is a red-flag sentence stating the age. If the KPI queries themselves fail, the brief still sends a short failure notice instead of numbers, never old numbers presented as new.
6. **Failure handling.** Bull attempts 3 with exponential backoff (same options as `notification-email`); on final failure write an audit row and send one plain-text notice to the same recipient ("brief failed, see logs"); never retry silently forever; no partial brief is sent.
7. **Duplicate prevention.** Job id `brief:<company>:<Dubai date>` (Bull ignores a second job with the same id) plus a unique constraint on `(company_id, brief_date)` in `engineering_brief_sends`; the processor inserts the row before sending and skips if it exists, so a restart or a double deploy sends at most one email per day. A deliberate manual re-send needs a flag.
8. **Content and privacy.** As in the design document: counts and top five oldest approved-not-released drawings by number and project, no assignee names, no filenames, no error text. Consultant approval and M4 release are separate lines.
9. **Tests.** Unit tests for the stale rules and the date boundary at 06:30 Dubai; an integration test with the Bull queue and a fake mail transport; a test that setting the switch to false produces no job.
10. **Dependencies.** Production SMTP is configured; a company id for the brief comes from environment configuration; the KPI SQL is shared with the BI views so that email and dashboard cannot disagree.

### F. Production validation without risking production

1. **Do not read production directly for this assessment.** This document did not.
2. **Volume assessment (first step, one read-only count query batch, run by an authorised person on the replica or restored copy):** rows per base table behind each view (drawings, revisions, RFIs, issues, import batches, projects) and the largest project. Decision rule: under about 500,000 rows in the biggest table, current views are expected to be adequate; above that, plan materialised views first.
3. **Isolation strategy, in order of preference.** (a) A Render read replica of the production database, if the plan supports it (to verify and price); (b) a restored copy of last night's backup into a temporary database of the same size, deleted after the exercise (cost for the days it runs); (c) a replicated, scrubbed sample. Production primary is queried only for the final smoke test described below and only with the 15 s timeout and connection limit 3.
4. **Query limits for validation.** Reader limit 3 connections, statement timeout 10 s, `default_transaction_read_only`, validation run outside working hours, and an abort rule: stop at once if primary CPU exceeds 50 percent or any query exceeds its timeout.
5. **KPI reconciliation.** Run `independent-kpis.js` against the same snapshot with the real company id supplied at run time (not committed), and compare each of the 22 tiles with the dashboard read within the same five minutes; overdue measures compared at one agreed timestamp. Any difference must be explained before acceptance; no metric is altered merely to agree.
6. **Tenant-isolation tests.** The extended matrix of B7 against at least two real companies (or one real and one synthetic company inserted into the copy), through database and through Superset.
7. **Performance acceptance.** Section 7 below.
8. **Rollback.** Validation happens on the copy, so rollback is deleting the copy. If the final smoke test on production is approved, rollback is `REVOKE` of the reader and removal of its views (a prepared down script) plus suspending the Superset service.

## 4. Security remediation sequence

1. **S1** Per-user SSO with MFA, retire the shared viewer account (blockers B1, B2).
2. **S2** Inventory of bypass call sites; interim token hardening (B3, first part).
3. **S3** Mapping-table views, per-company readers (B4, B5).
4. **S4** Separate `app_system` role and pool; remove the GUC policy (B3, final part); requires a release cycle and tests.
5. **S5** Network restriction (Cloudflare Access or allow-list) if still wanted.
6. **S6** Monitoring, rotation runbook, restore drill (B7).
S1 and S3 may proceed independently; S4 should not wait for BI go-live, because it protects the platform, not only BI.

## 5. Infrastructure and estimated cost

All figures are estimates from Render's published plan prices as used at provisioning on 25 December 2026. **No Render invoice has been seen by me, so nothing below is a confirmed invoice.** Confirm against the Render billing page.

| Item | Plan | Estimated per month | Status |
|---|---|---|---|
| Phase 3 Superset web service (`m4os-superset`) | Standard | USD 25.00 | Running, estimate |
| Superset metadata database (`m4os-superset-meta`) | Basic 256 MB | about USD 6.30 | Running, estimate |
| Phase 2 staging database (`m4os-staging-db`) | Basic 256 MB | about USD 6.30 | Running, estimate |
| Staging operations cron job (`m4os-staging-ops`) | Starter | about USD 1.00 (Render's minimum billing per cron service, to verify; run time adds a few cents) | Active, estimate |
| **Combined current estimate** | | **about USD 38.60** | Estimate, not invoiced |

Note that the Phase 3 report quoted about 31.30 for the two new items and counted the staging database in Phase 2; the combined figure above adds all four.

Estimated additions for production (to be priced before approval): a production Superset pair, same as staging (about USD 31.30); a read replica or temporary restored copy for validation (price depends on plan, to verify); Cloudflare Access (free to 50 users, verify above); Entra MFA (included if already licensed). After go-live the staging Superset and its metadata database (about USD 31.30) can be suspended, saving that amount.

**State of `m4os-staging-ops` (confirmed from the Render API today):** type cron job, plan Starter, runtime Docker, region Oregon, branch `staging/bi-pilot-phase3`, schedule `0 0 29 2 *` (29 February only, so next scheduled run is 29 February 2028; effectively manual-only), auto-deploy off, status **not suspended (active)**, last updated 25 Dec 2026 20:58 UTC. It is not billing for run time except when triggered. Recommendation: suspend it when you finish reviewing (restoring it is one call) or leave it active at the minimum cost; it must not be deleted before production rehearsals are done. I have not changed it.

## 6. Implementation dependencies

1. Entra app registration and group creation: needs an M365 administrator (you or IT).
2. Decision on the migration route for production views (D4) before any SQL is written.
3. Production region, plan and replica availability (to verify in the Render console).
4. Approval of the bypass remediation and a release slot for S4.
5. Push permission for the Phase 3 branch (it is not pushed after the local-only commits made now) so that the staging job can re-run the added independent checks.
6. Existing SMTP configuration in production for the brief.
7. A named owner for BI after go-live (rotation, access reviews).

## 7. Testing and acceptance criteria

1. **Security.** Zero cross-company rows in the full matrix; every attempt to set bypass or tenant flags through the BI path returns nothing; SSO login works, MFA enforced, a disabled user cannot log in; no credential in the repository, images, logs or screenshots (secret scan in CI); viewer cannot create, edit, export (unless D6 approved) or run SQL.
2. **Correctness.** All 22 tiles equal independent SQL on a production snapshot within the same five minutes; the four newly validated supporting measures also agree; documented definitions unchanged.
3. **Performance.** On production-sized data: cached chart p95 under 300 ms; uncached chart p95 under 3 s at 8 simultaneous users; full dashboard under 5 s cached and 10 s cold; zero statement timeouts in a 20-user test; reader connections never above 8; Superset memory under 1.5 GB; primary database CPU increase under 10 percentage points during the test.
4. **Freshness.** Every dashboard shows its query time; the brief (when enabled) shows last successful refresh and flags data over 26 hours old.
5. **Operations.** Rotation runbook executed once on staging; restore drill completed and timed; alerts fire on a deliberately induced failure.

## 8. Rollback strategy

1. **Superset.** Separate service: suspend it (data untouched); previous image redeployable by commit id.
2. **Database objects.** Everything BI is additive: schema `bi`, views, roles. The down script revokes grants, drops views and the mapping function, drops reader roles, in that order; tested on staging before any production run.
3. **SSO.** Keep the break-glass local administrator; reverting `AUTH_TYPE` to database login restores access.
4. **Bypass remediation.** Steps 2 and 3 are reversible because the old policy stays until Step 4; Step 4 is the only irreversible step and has its own release gate and a one-release soak.
5. **Brief.** Set the switch to false; no job is created.
6. **Data.** No BI step writes to application tables, so no data rollback exists to perform.

## 9. Recommended implementation phases

1. **Phase 4.0 (about 1 week, no production access).** Approve this plan; push the Phase 3 branch if permitted; re-run staging checks including the four new independent measures; SSO and MFA spike on the staging Superset with the Entra tenant.
2. **Phase 4.1 (about 1 to 2 weeks).** Bypass inventory and interim token hardening (S2) as a separate platform PR; multi-company view design with the mapping table on staging, with two synthetic companies and the full leakage matrix.
3. **Phase 4.2 (about 1 week).** Production-sized rehearsal on a restored copy or replica: volume, EXPLAIN tuning, performance targets, KPI reconciliation.
4. **Phase 4.3 (about 1 week).** Production provisioning of the BI pair and per-company reader for the pilot company, private network, secrets, monitoring, rotation, restore drill; pilot group of three users.
5. **Phase 4.4.** Wider rollout to managers; decide on the morning brief enablement as its own release; plan S4 (separate system role) as a platform release.
Total elapsed time is an estimate for planning, not a commitment.

## 10. Decisions requiring your approval

1. **D1** Identity provider: Microsoft Entra ID (recommended) or Google. Who owns the Entra app registration?
2. **D2** Access layer: SSO with MFA only (recommended first), or also Cloudflare Access.
3. **D3** Bypass remediation route: interim token hardening followed by the separate `app_system` role (recommended), or token hardening only, or no platform change.
4. **D4** Production SQL delivery: a numbered migration above 137 (recommended, with a down script), or a separately executed script as in staging.
5. **D5** Production validation method: read replica if available and affordable, otherwise a restored copy (recommended), and who is authorised to run the first read-only counts.
6. **D6** Whether engineering managers may export chart data (default: no).
7. **D7** Cache duration 15 minutes (recommended) and the 26-hour stale threshold for the brief.
8. **D8** Permission to add database indexes if tuning proves them necessary (each is a production migration).
9. **D9** Whether to push `staging/bi-pilot-phase3` (needed to re-run the staging job) and whether to open a PR for review (not merge).
10. **D10** Fate of the staging resources: suspend `m4os-staging-ops` now (recommended once reviewed), keep staging Superset running during Phase 4.0 to 4.2, suspend after production go-live.
11. **D11** Whether to place the production BI pair in the same region as the production database (recommended) and approval of its estimated cost before provisioning.
