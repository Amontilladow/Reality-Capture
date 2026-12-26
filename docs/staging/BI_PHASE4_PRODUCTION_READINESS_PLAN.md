# M4OS BI: Phase 4 production-readiness plan

Date: 26 December 2026. Revision 2 (Phase 4.0 amendments, same day; the changes are collected in section 11 and also applied in place where a statement had become wrong). Status: planning document. **Revision 4 (section 13) supersedes any earlier statement that contradicts it; sections 1 to 12 are kept as the historical record of how the plan developed.** Planning document only. Nothing in this plan has been built, scheduled or deployed, and production was not accessed to write it. Every item marked "to verify" rests on vendor behaviour that must be confirmed in a staging spike before it is relied on.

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
| B8 | Freshness is mislabelled: the dashboards show a query time, and no genuine extraction or refresh process exists, so "last refresh" cannot truthfully be reported; three different timestamps must be shown separately (section 11.1) | Medium | E |
| B9 | Superset runs 1 worker x 4 threads: at most 4 simultaneous chart queries; capacity above 8 users is untested; raising workers without raising the reader's connection limit causes refused connections (measured, section 11.3) | Medium | D |
| B10 | Entra role mapping fails open in Superset's default configuration unless the registration role is set to an empty role (code reading, section 11.5) | High | A |

## 3. Proposed technical solutions

### A. Authentication and access control

1. **SSO.** Superset uses Flask-AppBuilder, which supports OAuth/OIDC providers and LDAP (to verify against 6.1.0 in a staging spike). M4 already runs Microsoft 365, so the recommended provider is **Microsoft Entra ID via OAuth/OIDC**. Alternatives: Google Workspace OAuth if staff use Google accounts; Keycloak only if M4 wants to host its own (not justified).
2. **MFA.** Superset has no MFA of its own. MFA is inherited from the identity provider: enforce it for the Superset application in Entra (Conditional Access, or security defaults if the tenant has no paid policies). Local passwords are then disabled for everyone except one break-glass administrator whose password is stored in the password vault and used only if SSO fails.
3. **Per-user accounts.** Retire `m4os_bi_viewer`. Accounts are created on first SSO login (`AUTH_USER_REGISTRATION`) with role assignment from the identity provider (`AUTH_ROLES_MAPPING`, `AUTH_ROLES_SYNC_AT_LOGIN`). **Correction:** the original sentence "a user in no mapped group receives no role and sees nothing" was an assumption and is wrong for the library code in Superset 6.1.0 (Flask-AppBuilder 5.3.1): with registration on, the registration role (default `Public`) is always added, and a user whose mapping yields no roles is still logged in. The required settings and the test matrix are in 11.5.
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
3. **Remediation, recommended sequence** (all changes need your approval and a release plan; none is made in this phase). **Superseded in part by the security review in 11.4, which recommends going straight to the separate role (Step 3) and treating the token (Step 2) as optional.**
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
| Concurrent BI users | 20 as a design target only; **demonstrated capacity today is 8** (no errors); 12, 20 and 30 are untested and are not claimed | 100 staff, managers only, mostly reading cached pages |
| Chart response, cached | under 300 ms | measured 80 ms |
| Chart response, uncached | p95 under 3 s at 8 users | measured 3.7 s: needs the optimisation below |
| Dashboard full load | under 5 s cached, under 10 s cold | 10 to 15 charts per dashboard |
| Cache duration | 15 minutes for tiles and charts, labelled with the query time; manual refresh button stays | data changes by the hour, not by the second |
| Reader connections | limit equal to total threads plus 2 (see 11.3); today 1 x 4 threads against a limit of 5 | measured refusals when threads exceed the limit |
| Superset memory | alert at 1.5 GB of 2 GB; current Standard plan is enough | 426 MB peak |

Order of work, cheapest first (infrastructure last):
1. **Measure on production-sized data** in the replica or restored copy (workstream F). Do not tune against 36 synthetic drawings.
2. **Query shape.** Collapse the 4 to 5 near-identical tile queries on a dashboard into fewer chart calls, drop unused columns, and check each view with `EXPLAIN (ANALYZE)` for sequential scans on `company_id`, `project_id`, `status`, `deadline` and `due_date`; add indexes only where a plan proves it (decision D8, as indexes are production migrations).
3. **Cache before servers.** 15-minute cache, dashboard cache warm-up after each deploy (the existing load script does it), asynchronous loading is not needed.
4. **Pre-aggregation.** If a view is slow at production volume, add one materialised view per heavy dashboard refreshed by the existing Nest scheduler (no new worker), which would also create a genuine "reporting data refreshed" timestamp (see 11.1); without it no refresh timestamp exists.
5. **Then capacity, only if the load tests in 11.3 fail.** Two gunicorn workers on the same Standard plan (memory permits; reader limit must rise with it). A larger plan or a second instance, and Redis for a shared cache, only if measured p95 misses the target after steps 1 to 4. Not recommended now.

### E. Data freshness and morning brief (implementation design, not built; revised in 11.1)

1. The earlier text of this section used "last successful refresh" for a query time. That was wrong and is withdrawn: there is no extraction, replication or materialised-view process, so no refresh exists to report. The truthful definitions, the dashboard panel and exactly what the brief may say are in **11.1**.
2. Unchanged from the first issue: schedule `@Cron('30 6 * * *', { timeZone: 'Asia/Dubai' })` using the existing scheduler; Bull queue and processor in a new `engineering-brief` module; one recipient from `ENGINEERING_BRIEF_RECIPIENT` (a list is rejected); email only through `EmailService`; no WhatsApp path; `ENGINEERING_BRIEF_ENABLED` false by default; Bull 3 attempts with backoff; one email per day through job id `brief:<company>:<Dubai date>` plus a unique `(company_id, brief_date)` row written before sending; content limited to counts and the five oldest approved-not-released drawings by number and project, no assignee names, filenames or error text; consultant approval and M4 release on separate lines.
3. Failure: if the KPI queries fail after retries, one short plain notice is sent ("brief failed, no figures") and never stale numbers.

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
4. **Freshness.** Every dashboard shows the three timestamps of 11.1 under their correct names; no label says "refresh" unless a refresh process exists; the brief (when enabled) reports only what 11.1 permits.
5. **Operations.** Rotation runbook executed once on staging; restore drill completed and timed; alerts fire on a deliberately induced failure.

## 8. Rollback strategy

1. **Superset.** Separate service: suspend it (data untouched); previous image redeployable by commit id.
2. **Database objects.** Everything BI is additive: schema `bi`, views, roles. The down script revokes grants, drops views and the mapping function, drops reader roles, in that order; tested on staging before any production run.
3. **SSO.** Keep the break-glass local administrator; reverting `AUTH_TYPE` to database login restores access.
4. **Bypass remediation.** Steps 2 and 3 are reversible because the old policy stays until Step 4; Step 4 is the only irreversible step and has its own release gate and a one-release soak.
5. **Brief.** Set the switch to false; no job is created.
6. **Data.** No BI step writes to application tables, so no data rollback exists to perform.

## 9. Recommended implementation phases

1. **Phase 4.0 (about 1 week, no production access).** (Revised order in 11.7.) Approve this plan; push the Phase 3 branch if permitted; re-run staging checks including the four new independent measures; SSO and MFA spike on the staging Superset with the Entra tenant.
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
7. **D7** Cache duration 15 minutes (recommended); the brief's "no recorded change" notice threshold (3 calendar days excluding Friday and Saturday is proposed, to be tuned).
8. **D8** Permission to add database indexes if tuning proves them necessary (each is a production migration).
9. **D9** Whether to push `staging/bi-pilot-phase3` (needed to re-run the staging job) and whether to open a PR for review (not merge).
10. **D10** Fate of the staging resources: suspend `m4os-staging-ops` now (recommended once reviewed), keep staging Superset running during Phase 4.0 to 4.2, suspend after production go-live.
11. **D11** Whether to place the production BI pair in the same region as the production database (recommended) and approval of its estimated cost before provisioning.

## 11. Phase 4.0 amendments (26 December 2026)

Everything below was added in response to the Phase 4.0 instruction. Evidence marked "measured" was produced on a throwaway local PostgreSQL 16 and the local Superset 6.1.0 install, not on Render staging, and not on production; marked "code reading" means read from the installed Superset 6.1.0 and Flask-AppBuilder 5.3.1 source; marked "to verify" is not yet established.

### 11.1 Freshness: three timestamps, correctly named

**Definitions.**
1. **Source-data freshness** (what M4OS last recorded). The newest change time of the underlying records, taken from the records themselves: `latest_drawing_change`, `latest_rfi_change`, `latest_issue_change`, `latest_import_batch`, already exposed by `bi.data_freshness` as the maximum of each table's update time. It is a last-recorded-change time, not a synchronisation time, because there is nothing to synchronise: the views read the live tables. Limits: (a) it is only as good as the discipline of the update-time column (to verify that every write path maintains it); (b) a hard delete leaves no trace; (c) a quiet day and a broken application look the same. Projects have no change column exposed; they are reported without a freshness time.
2. **Last successful BI query** (when the reporting database answered). The completion time of the most recent query of the freshness panel that returned without error. This shows that the reporting path (Superset, network, reader login, views) worked at that moment. It says nothing about the data being current.
3. **Cache generation time** (when the displayed numbers were computed). Each Superset chart shows when its cached result was produced (the "Cached" indicator carries the time). A cached tile can therefore be older than item 2 by up to the cache lifetime.

**Rule.** A successful query on live views is not a data refresh. The words "refresh" and "refreshed" are not used on any dashboard or in the brief unless a genuine refresh process exists (for instance a materialised view refresh, which would then be a fourth timestamp, named "reporting data refreshed").

**Dashboard design.** Each dashboard's footer panel is renamed "Freshness" and shows: the four source change times (labelled "Latest recorded change in M4OS"); "Last successful BI query" from a panel whose cache is switched off, so it reflects a live query each time the page is opened (to verify that a zero cache timeout on a single chart behaves as intended in 6.1.0); and a note directing the reader to the "Cached" label on each chart for generation time. The existing note text is corrected accordingly. When the freshness panel's query fails, the panel shows its error, which is itself the signal that the BI path is down.

**What the morning brief can truthfully report.** The brief queries the database directly, not through Superset, so it has no cache. It reports:
1. "Report generated: <Dubai time>" (the time its queries completed).
2. "Latest recorded change in M4OS: drawings <time>, RFIs <time>, issues <time>, import batch <time>", each with its age.
3. A neutral notice "No recorded changes since <time> (<n> days)" when the newest change is older than the D7 threshold. The brief does not claim that the data is stale or that a synchronisation failed, because source freshness cannot distinguish an idle site from a failing pipeline.
4. If the brief's own queries fail: only the failure notice (no figures).
5. If `updated_at` coverage cannot be confirmed for a table, the line for that table reads "freshness not available". The table `bi_refresh_log` and the 26-hour stale rule from revision 1 are withdrawn.

### 11.2 Multi-company connection isolation: test plan and measured behaviour

**Design under test.** One reader login per company (`bi_reader_<slug>`), one mapping table, views that return rows only where the company id equals `bi.session_company()`, a function that looks the company up from `session_user`; the connection option `app.current_company_id` remains set and is required to agree with the mapping; one Superset Database object per company.

**Actual connection behaviour (code reading and measured).**
1. **Superset does not pool data connections.** `Database.get_sqla_engine` sets `poolclass = NullPool` by default (`superset/models/core.py`, line 495) and no call site in the package passes `nullpool=False` (searched). Every query therefore opens a new PostgreSQL connection with the stored credentials and connect options, and closes it afterwards. The `SQLALCHEMY_ENGINE_OPTIONS` pool settings (3 plus 2 overflow) in our configuration apply only to Superset's own metadata database. Consequence: there is no connection reuse between requests, hence no session state, including any SET, carries from one request to the next.
2. **Measured, NullPool (as Superset behaves).** Two reader logins, 200 sequential requests alternating at random between them: 0 wrong contexts; 99 and 101 distinct backend processes, no process shared between the two companies. 400 requests on 4 concurrent threads: 0 wrong contexts, no shared backend process. In every request `session_user` and `current_user` equalled the intended login, the mapped company matched, and the connection option matched.
3. **Measured, pooled connections (not how Superset behaves, but the hazard to exclude).** A SQLAlchemy QueuePool reuses the same backend: 200 alternating requests used 1 backend per company, with 0 wrong contexts because each company has its own engine. But a session-level setting committed through one request **persisted into the next request on the same pooled connection** (after the test set `app.current_company_id` to the other company, the next checkout still showed the other company's value, while `session_user` and the mapped company stayed correct). This is why the design anchors company selection on `session_user` through the mapping, not on the settable parameter, and why any future pooling needs reset-on-return.
4. **Measured, statements a reader can issue.** `SET ROLE` to another reader and `SET SESSION AUTHORIZATION` were refused ("permission denied"). `set_config` of `app.system_bypass`, `app.platform_owner` and `app.current_company_id` was **allowed** (it is allowed for any role, which is the platform weakness of B.1); with the mapping design these did not change which rows the views returned, which is the property being relied on. Writes were refused (read-only transaction) and the mapping table was unreadable by the readers.
5. **Measured, connection limits.** With a per-role limit of 5, 12 concurrent threads against NullPool had 49 of 400 requests refused with "too many connections for role"; these are errors, not queueing. One company exhausting its limit did not affect the other company's login. A failed connection (wrong password) left the next request working.

**Staging validation to run before any production step** (extension of `isolation_tests.py` and the Phase 3 database matrix; staging only):
1. Create two synthetic companies with distinct data, two reader logins, two Superset Database objects with their datasets and per-company viewer roles.
2. Alternate requests between the two Superset databases through the REST API, 500 sequential and 500 concurrent (4, then 8 threads), asserting after every request that the returned rows and the freshness panel belong to the intended company.
3. During the run, sample `pg_stat_activity` for each reader login: expected distinct backends per company, no backend ever serving both, count never above the limit.
4. Kill a database connection mid-request (terminate backend) and stop the database briefly; confirm the next requests reconnect with the right context and that no partial result is shown as complete.
5. Issue from each reader: `SET`/`set_config` on the three parameters, `SET ROLE`, `SET SESSION AUTHORIZATION`, `RESET ROLE`, `DISCARD ALL`; then re-run the data checks on the next request.
6. Repeat 2 and 5 with a QueuePool variant of a test harness only, to prove the reset behaviour if pooling is ever introduced; Superset itself is not to be configured to pool.
7. Run the checks as the Superset admin and as a per-company viewer, and confirm the viewer cannot choose the database or issue SQL.
8. Acceptance: zero wrong-context responses; `session_user` as expected in every sample; zero cross-company backends; refusal of all role changes; every parameter change inert.
The probe used for the measurements above is `infrastructure/staging/superset/connection_isolation_probe.py` (scratch values only).

### 11.3 Actual concurrency configuration and load-test plan

**Inspected configuration (Superset service as deployed).**
1. Web workers: 1 (`gunicorn --workers 1 --threads 4 --timeout 60`, from `entrypoint.sh`), so the `gthread` model: 4 request threads in one process.
2. Maximum concurrent chart queries: 4. Each chart request holds one thread for the duration of its query. Because the same threads serve page loads, static assets and metadata API calls, the effective figure for charts is at most 4 and often fewer during a page load.
3. Data connection pool: none (NullPool, 11.2). Peak `bi_reader` connections therefore equal busy threads, up to 4, against a role limit of 5. Overflow: not applicable. If workers are raised to 2 (8 threads) the limit of 5 would refuse connections (measured, 11.2 item 5), so any thread increase must raise the role limit first.
4. Metadata database pool: 3 plus 2 overflow, `pool_pre_ping` on, enough for 4 threads; the maximum connections of the Basic 256 MB plan is to verify.
5. Queueing behaviour: requests beyond the 4 busy threads wait in the server's listen backlog until a thread is free; a request still waiting at the 60 s gunicorn timeout is killed. There is no application queue and no per-user fairness. The load test saw this as latency growth without errors at 8 users (average chart time 485 ms at 1 user, 1,114 ms at 4, 2,549 ms at 8).
6. Throughput observed: about 3.5 charts per second at saturation (132 chart requests in 36.9 s at 4 users, 42.8 s at 8).
7. Dashboard refresh behaviour: no automatic refresh is configured, so load comes from page opens and manual refresh; one dashboard open fires one chart request per tile and chart (10 to 15), and a browser sends several at once. A manual refresh with "force" bypasses the cache and runs every chart again; a user can therefore multiply load, and one user pressing refresh repeatedly can occupy all four threads. Mitigations to test: limit refresh to `BI_Admin` or lengthen the cache, and rate limiting is already on for the login only.
8. **Model, not a claim.** At about 3.5 charts per second, 20 users each opening a 12-chart dashboard cold in the same minute would need about 70 seconds of full capacity, so the last user could wait roughly a minute; with warm cache (about 80 ms per chart) the same burst needs a few seconds. These are predictions to be tested. **Capacity above 8 users is not claimed.**

**Staging load-test plan (8, 12, 20, 30 concurrent users; no new infrastructure).**
1. Extend `load_test.py` to simulate users, not just threads: each virtual user opens one of the four dashboards (all of its chart calls fired with a browser-like parallelism of 6), waits 20 to 60 s of think time, and repeats for 5 minutes. Run each level cold (cache cleared, force on) and warm (cache on), and a mixed run with 10 percent of users pressing refresh.
2. Levels: 8, 12, 20, 30 users, one run each, plus a repeat of the existing 1, 4, 8 baseline for comparability.
3. Measure per run: dashboard completion time (p50, p95, max), chart p95, queue delay (time from request send to first byte minus the single-user service time, plus gunicorn thread occupancy), `bi_reader` connections (sampled every 0.5 s from the database, excluding the sampler), CPU and memory of the Superset service and of the staging database from Render metrics, error counts including statement timeouts and refused connections, and cache hit ratio.
4. Pass levels (to be agreed, D7): no errors; dashboard cold p95 under 10 s; warm p95 under 5 s; memory under 1.5 GB; reader connections never above the limit.
5. Decision rule: if a level fails, first apply query and cache measures (fewer chart calls per dashboard, longer cache, refresh restricted), re-test, and only then consider a second worker with the reader limit raised in step. No capacity claim above the highest passing level, and no infrastructure change to satisfy a target.
6. Cost and risk: the tests run on the existing staging service, add a few minutes of query load on a 256 MB database with synthetic data (a larger synthetic data set is advisable for the 20 and 30 runs, to be agreed), and need no new resource.

### 11.4 Bypass remediation: focused security review

**Interim token approach** (a secret value that the policy compares with the flag).
1. **Where the token lives.** In the backend's environment secret and, for the policy to compare against, in the database (a table or a function body readable only by the owner). So it exists in two places, and the application process memory of every component that uses the shared database service.
2. **Who can read it.** Any code running in the API process can read the environment value, including every module and dependency, not only the few that need system access. In the database, only the owner and a security-definer function if written correctly (to verify `search_path` and privilege hygiene in a test).
3. **SQL injection or arbitrary-query paths.** An attacker who can run arbitrary statements in an *ordinary* transaction cannot read the token from the database if the table is owner-only. But an attacker with arbitrary SQL *inside a transaction that the application has already made a system-bypass transaction* can read it back with `current_setting('app.system_bypass')`, because the application sets it there. So the token protects only against injection outside the bypass call sites, and the legitimate call sites are the ones with the largest exposure (login, invitation, webhooks).
4. **Logs, errors, traces, diagnostics.** The token travels as a bind parameter of `set_config`. It would be exposed by: PostgreSQL statement logging with parameters (`log_statement`, `log_min_duration_statement` with parameter logging, or `auto_explain`), `pg_stat_activity` query text if the driver ever uses the simple protocol, driver or ORM debug logging, error messages and stack traces that echo parameters, APM or tracing tools that capture query parameters, and database dumps of function bodies. Whether any is enabled in production is to verify. A leak in any of these is a permanent credential leak that an attacker can use without any further vulnerability.
5. **Replay and reuse.** A transaction-local setting (`set_config(..., true)`) is discarded at transaction end, which is good. But any session that knows the token can set it, at session level (`false`), and on a pooled connection that setting then persists into later requests handled by the same connection (the same persistence measured in 11.2 item 3). The token is a static shared secret with no expiry, no per-use binding and no audit of who used it, so a leaked value works until rotated, and rotation needs a coordinated change of the policy and the application.
6. **Does transaction-local scope safely contain its lifetime?** Only when the application sets it with `true` and nothing else sets it. It does not stop an attacker from setting it session-wide once the value is known, and it does nothing against the existing flag value `'true'`, which anyone can set today. So it narrows the risk to token disclosure; it does not remove the freely settable variable.

**Separate `app_system` role approach.**
1. **Where the credential lives.** A second database password held only by the component that creates the system pool. The ordinary runtime pool has no way to become `app_system`: `SET ROLE` needs membership, and none is granted (the measured refusal in 11.2 item 4 is the same mechanism).
2. **Injection effect.** SQL injected in an ordinary request runs as the ordinary role. The bypass policy is attached to `app_system` only, so no setting an attacker controls opens other tenants. This removes the freely settable variable altogether, which is the stated end condition.
3. **Logs and diagnostics.** The credential is a connection secret, as the runtime password already is, handled by the existing secret practices and rotated with the same runbook; it never appears as a bind parameter or in SQL text.
4. **Replay.** There is nothing to replay inside the database; stealing the credential is a separate theft (environment or deployment secret), and the pool can be limited by network rules and connection limits, and audited through its distinct login name in logs.
5. **Residual risks.** Code that uses the system pool still has full cross-tenant read access and can be abused if it takes attacker-controlled SQL, so each call site must remain parameterised and minimal; a compromise of the API host takes both secrets. Role creation permission on the production database is to verify (Phase 2 created roles on staging).
6. **A third, narrower option** worth evaluating for the few call sites: replace each legitimate bypass operation with a security-definer function that does exactly one job (for example "accept invitation" or "look up company by registration token") and grant execute on it to the ordinary role. This removes generic bypass entirely, but costs a function per operation and a larger code change.

**Comparison.**
| Question | Token in the policy | Separate role |
|---|---|---|
| Freely settable bypass variable removed | No (still exists; only a guess or leak opens it) | Yes |
| Injection in a normal request | Protected unless token leaked | Protected |
| Injection inside a bypass call site | Token readable, escalates | Escalates for that transaction only (role already is system) |
| Disclosure via logs, errors, traces | Credential leak, silent | Connection-secret handling already in place |
| Replay after leak | Yes, until rotated and re-deployed | Needs credential theft |
| Pooled connection contamination | Possible if set at session level | Not applicable |
| Effort and risk | Small, reversible | Moderate: second pool, policies, tests |
| Meets "no ability to bypass via a settable variable" | No | Yes |

**Recommendation (safest practical route).** Go directly to the separate `app_system` role, preceded by the call-site inventory and by converting any call site that can use `withTenant` or a narrow security-definer function. Do not ship the token interim as a security control: it keeps the settable variable and adds a secret that can leak invisibly. If role creation proves impossible on production (to verify), the token is the fallback, with statement-parameter logging confirmed off, rotation documented and the inventory completed first. Ship the old `system_bypass` policy removal only after one release cycle of both mechanisms, with a CI test that no policy accepts a session variable. The same treatment is needed for `app.platform_owner` (migration 108). Nothing is implemented in this phase.

### 11.5 Entra SSO fail-closed: findings and staging test matrix

**Findings from reading Flask-AppBuilder 5.3.1 (the version bundled with Superset 6.1.0), code reading only:**
1. `AUTH_USER_REGISTRATION = False` (our current staging value) means an OAuth user with no existing Superset account is rejected. If it is switched on to allow first-login account creation, the registration role (`AUTH_USER_REGISTRATION_ROLE`, default `Public`) is added to every new user in addition to mapped roles. **An unmapped but authenticated Entra user would therefore be logged in with the Public role, or with whatever role the registration setting names.**
2. A user whose mapping yields no roles is still logged in (the code only fails on missing username, inactive user, or registration refused); the result is a user with no roles, not a refused login. Fail-closed therefore needs either a registration role that carries no permission, or a small custom security-manager override that returns no user when the computed roles are empty.
3. Roles are re-calculated at login only when `AUTH_ROLES_SYNC_AT_LOGIN` is true (the default is false, so a user's roles stay as first assigned). Revocation then takes effect at the user's next login, not during an existing session: the role objects are read from the Superset database on each request, so an already signed-in user keeps access until the session ends or an administrator changes the account.
4. For the Azure provider the library takes `role_keys` from the `roles` claim of the ID token (App Roles), which avoids the group-overage problem of group IDs. Entra groups would require a custom provider call; recommend App Roles. To verify against a real Entra tenant.
5. `PUBLIC_ROLE_LIKE` is `None` in our configuration (no anonymous access). Superset's `Public` role still exists and is what the default registration role names.

**Required configuration to be tested (not applied):** `AUTH_TYPE` OAuth with Entra; `AUTH_USER_REGISTRATION = True` only together with `AUTH_USER_REGISTRATION_ROLE = "BI_NoAccess"` (an empty role created by `roles.py`); `AUTH_ROLES_MAPPING` from the three Entra App Role values to `BI_Admin`, `BI_EngineeringManager`, `BI_Viewer`; `AUTH_ROLES_SYNC_AT_LOGIN = True`; `PERMANENT_SESSION_LIFETIME` 8 h or shorter; an override so that a user whose roles contain only `BI_NoAccess` is refused at login with a clear message (fail closed on purpose, instead of relying on an empty role); local database login retained for a single break-glass administrator.

**Staging test matrix** (a staging Entra app registration and test users; run only after approval of a spike):
| # | Case | Expected result |
|---|---|---|
| 1 | Authorised BI administrator | Login; `BI_Admin` only; can edit datasets and dashboards; no SQL Lab |
| 2 | Authorised engineering manager | Login; `BI_EngineeringManager` only; read-only |
| 3 | Authorised read-only viewer | Login; `BI_Viewer` only; no export, no edit |
| 4 | Authenticated Entra user with no authorised M4 role | Login refused (or lands on a page with no data and no menu); no dashboard, dataset, chart, API result or Public-role permission; verified with the REST API, not just the interface |
| 5 | User removed from an authorised role | At next login roles recalculated to none, login refused; existing session ends at the lifetime or by admin deactivation (documented gap) |
| 6 | Disabled Entra account | No new login at the identity provider; existing Superset session lasts until expiry unless deactivated by an administrator (documented gap, to measure) |
| 7 | Expired session | Redirect to login; API calls with the old cookie refused |
| 8 | Existing session after access revocation | Measure how long access continues; set lifetime and the admin deactivation runbook to the measured value |
| 9 | Break-glass administrator | Local login works with a long password in the vault; usage logged; disabled in normal operation by procedure, SSO unavailable test passes |
| 10 | Role mapping with two roles on one user | Combined permissions equal the union; no escalation beyond intended |
| 11 | Mapping value changes at the provider | Next login reflects it (tests `AUTH_ROLES_SYNC_AT_LOGIN`) |
| 12 | Default roles | After every case, list the user's roles and permissions: no `Public`, `Gamma`, `Alpha`, `sql_lab` or other default role present |
The documented behaviour of `AUTH_ROLES_MAPPING` and `AUTH_ROLES_SYNC_AT_LOGIN` is treated as unproven until cases 4, 5, 8 and 11 have passed on 6.1.0.

### 11.6 Acceptance criteria changes

1. Add: three timestamps displayed and named as in 11.1; no word "refresh" without a refresh process; the brief reports only items 1 to 5 of 11.1.
2. Add: multi-company probe acceptance of 11.2 on staging before any production company is provisioned.
3. Replace the performance acceptance line by the per-level pass criteria of 11.3 and state the capacity claim as the highest passing level only.
4. Add: Entra matrix of 11.5 all passed, including a REST API check that an unmapped user receives nothing.
5. Add: no policy on any table accepts a freely settable session variable (after Step 3 and one release cycle), checked by an automated catalog test.

### 11.7 Revised implementation order

1. **4.0a (no production access, no resources).** Approve this revision; decide D12 to D15 below.
2. **4.0b.** Staging spike for Entra on the existing staging Superset (needs an app registration; changes Render configuration, so needs your explicit approval at that point).
3. **4.0c.** Staging multi-company build and the 11.2 validation; staging load tests of 11.3 (the extended script is written and run only with approval; the branch must be pushed for the service to receive it).
4. **4.1.** Bypass call-site inventory and the separate-role design on staging first (not the token).
5. **4.2.** Production-size rehearsal on a replica or restored copy, once 4.0c passes.
6. **4.3.** Production BI provisioning for the pilot company with per-company reader, private network, secrets, monitoring and restore drill.
7. **4.4.** Wider rollout; brief enablement as its own approval; separate-role release as a platform release (it should not wait for BI).
The earlier timings are unchanged and remain estimates; the Entra spike and the load tests add about one week.

### 11.8 Unverified items (explicit list)

1. Entra App Role claim and the exact role-mapping behaviour in a real tenant.
2. Per-chart cache timeout of zero in Superset 6.1.0, and the cached-time indicator text.
3. That update-time columns are maintained on every write path of the four tables (also the deletion blind spot).
4. Role creation rights, statement-parameter logging settings and `log_connections` on the production database.
5. Render read-replica availability and price; Cloudflare Access pricing for 100 users; cron minimum billing; maximum connections of the Basic 256 MB metadata database.
6. All figures in sections 3.D and 11.3 above the measured 8-user level.
7. All cost figures, which remain estimates from published plan prices and are unchanged from revision 1.

### 11.9 Remaining decisions (short list)

D1 to D11 of section 10 stand. New or amended:
1. **D12** Freshness wording: approve the three timestamp names and the withdrawal of "last successful refresh" and the 26-hour rule.
2. **D13** Bypass route: approve going directly to the separate `app_system` role (recommended), with the token only as a fallback.
3. **D14** Authorise a staging Entra spike (needs a staging app registration and a Render configuration change) and a staging multi-company and load-test run (needs the branch pushed).
4. **D15** Approve the fail-closed login override (refuse users with no mapped role) rather than relying on an empty role alone.
5. **D7** (amended): cache duration and the brief's "no recorded change" threshold.

## 12. Revision 3 corrections (Phase 4.0a, 26 December 2026)

Full supporting detail and code references are in `BI_PHASE4_0A_REPORT.md`, sections 5 and 6. Summary of changes to earlier text:
1. **Bypass call sites:** 64 production invocations in 30 files (51 system, 13 platform owner), not "about 16". Class split D 27, P 19, PO 13, R 2, N 3. The two flags are remediated separately.
2. **Flask-AppBuilder version:** the deployed image's version is unconfirmed (reported as 5.0.2 for the 6.1.0 image; local rehearsal used 5.3.1); the OAuth fail-open logic is identical in both.
3. **Unmapped Entra user:** measured locally to receive a session with the empty `Public` role and no useful access while `PUBLIC_ROLE_LIKE` is unset; the fail-closed override remains a required design objective.
4. **Break-glass:** one `AUTH_TYPE` at a time; the local-login statement in 11.5 is replaced by CLI recovery plus an environment switch.
5. **Role creation:** unverified on production; the staging success is not evidence for it.
6. **Views:** the mapped-company predicate is the real boundary (row-level security can be opened by the bypass flag) and every joined table needs its own company predicate.
7. **Freshness:** the import-batch time is a creation time.
8. **Configuration drift** and unpushed commits are recorded as outstanding Phase 3 items.

## 13. Revision 4 (26 December 2026, after S1 and S2): controlling corrections

This section is authoritative. Where an earlier section says otherwise, this section applies and the earlier text is historical.

1. **Entra assignment.** Initial staging spike uses individual user assignment to the `BI.Viewer` App Role. No groups are used. Wherever sections 3 to 12 speak of removing a user "from the group" to revoke access, read: remove the user's App Role assignment (or disable the account) in Entra.
2. **Session lifetime.** The Entra-mode default is two hours (`BI_SESSION_SECONDS`, 7200). The eight-hour figure in section 3, item 6 is superseded. A removed user is refused at the next sign-in and loses access in an open session at the next request after roles are reduced; the session lifetime bounds the worst case.
3. **Break-glass.** There is no parallel local login and no custom login route (one authentication type at a time). Recovery is by the Superset command line on the service (`superset fab reset-password`, `create-admin`, `list-users`) plus a documented switch of `BI_AUTH_MODE` back to `db` and a restart. The local-administrator statements in sections 3 (item 2), 11.5 (test 9) and 12 (risk and rollback text) are replaced by this procedure.
4. **Production backup restoration.** Restoring, copying or replicating production data, including a restored backup copy or replica as the validation route (section 5, F, item 3 and decision D5), is classified as production-data access and needs separate written authorisation before any step is taken. Until then validation uses only throwaway local databases with synthetic data.
5. **Staging operations job.** `m4os-staging-ops` is preserved and must not be suspended. Decision D10 ("suspend `m4os-staging-ops` now") is withdrawn. No staging resource (database, Superset, metadata database, environment group, cron job, Blueprint) is changed, suspended or deleted without separate authorisation.
6. **Migrations.** Migrations 127 and 128 stay untouched and the ceiling is 137. Any migration above 137 (including the production BI views in decision D4, the security-definer lookup functions, and the `app_system`, `app_platform_owner` and migrator roles) needs separate written approval. The recommendation in D4 is not an approval.
7. **Branch state.** The Phase 3 branch `staging/bi-pilot-phase3` is pushed (remote tip `e099acc6`) and is preserved unchanged. The Phase 4 preparation branch `staging/bi-phase4-prep` is pushed (S2) and contains the Phase 3 tip plus the Phase 4 planning commits and S1. Statements in earlier sections or in `BI_PHASE4_0A_REPORT.md` that commits are "local", "not pushed" or that push permission is awaited are historical.
8. **Scope of what is prepared.** S1 added design documents, local SQL and tests, and one staging YAML correction (`BI_SQLLAB_ENABLED` set to "false"). Entra registration, bypass remediation (separate pull requests), staging execution and production BI rollout remain separate workstreams, each needing explicit approval. Nothing here authorises deployment or production activity.
9. **Load test.** On local synthetic data a 30-user cold or refresh burst exceeds the current 10-second working target (p95 about 19.6 and 20.5 seconds). The target is a working number, and the local figure is not capacity evidence; it is a risk marker to be re-measured in an authorised staging run.
