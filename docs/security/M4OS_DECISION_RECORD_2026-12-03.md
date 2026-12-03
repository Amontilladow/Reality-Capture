# M4OS Decision Record and Implementation Plan, 3 December 2026

Branch `security/remediation-phase-2`, 20 commits ahead of `main`. Local only. Nothing is pushed, merged, deployed or run against production. Migration 106 has not been executed anywhere. Migration 107 has been executed only on disposable local databases with synthetic data. This record follows the Phase 2 verification report (`M4OS_PHASE2_VERIFICATION_REPORT.md`) and supersedes its section 15.

## 1. Decisions recorded

| # | Decision (owner, 3 December 2026) | State | Evidence |
|---|---|---|---|
| D1 | Keep three verification fixes: `0946d29` (PostgreSQL parameter typing in `UsersService.update`), `4cb35aa` (Redis fail-fast), `8ec7218` (migration 107 `api_keys` policy correction) | Recorded. No code change. | Commits unchanged since the Phase 2 report. |
| D2 | Audit endpoints follow the approved six-role all-projects policy, not role weights | Implemented, commit `99fa601` | Section 2 |
| D3 | Keep the MEP and civil General Manager and Operations Manager variants in the all-projects list | Recorded. No code change. | Unit test admits all nine listed roles; audit guard test covers the three variants. |
| D4 | `SESSION_FRESHNESS_DB_CHECK=all`; test database failure, performance and the Redis-restart gap | Implemented, commit `faca2f8` | Section 3 |
| D5 | API-key policy: plan first, do not implement | Plan delivered | `M4OS_API_KEY_LIFECYCLE_PLAN.md` |
| D6 | Migration approval withheld for 106 and 107; prepare review, analysis and strategy; no pre-deploy change | Plan delivered. Nothing executed. | `M4OS_MIGRATION_AND_DEPLOYMENT_PLAN.md`, `prod-verification/`, `rollback/106_down.sql` |
| D7 | Keep six items in the unresolved-risk register | Done | Section 5 |

## 2. Audit endpoints (D2)

2.1 Change. `GET /audit` and `GET /audit/project/:projectId` now use `AllProjectsRoleGuard`, which admits exactly the roles in `ALL_PROJECTS_ACCESS_ROLES` (and any `PROJECT_ACCESS_EXTRA_ROLES`). The weight-based `@Roles('company_admin','engineering_manager')` was removed from both routes. The error code `INSUFFICIENT_ROLE` is unchanged, so clients are unaffected.

2.2 Behaviour, tested against the real controller on real PostgreSQL.

| Role | Before | After |
|---|---|---|
| Super Admin, Company Admin, Engineering Manager | allowed | allowed |
| Chairman, General Manager, Operations Manager | 403 | allowed |
| MEP and civil variants | 403 | allowed |
| Technical Director, with project membership | allowed for that project | 403 |
| Project Director, BIM Manager, Project Manager, ordinary members | 403 | 403 |

2.3 Behaviour change to note: a Technical Director who holds a project membership could previously read that project's audit log (weight 80). By your instruction that no longer applies. If it was relied on, grant the role through `PROJECT_ACCESS_EXTRA_ROLES` only after a new decision.

2.4 Both routes keep the project-id format check (400) and project-access check. A demoted Company Admin loses audit access on the next request. A Company Admin of another company reads only its own rows.

## 3. Session freshness mode `all` (D4)

3.1 Change. Every authenticated request now confirms in the database that the user is active and replaces the role claim with the current database role. The default is `all` in code, `render.yaml` and `.env.example`. An unknown value now resolves to `all`. `privileged` and `off` remain available. The `render.yaml` edit takes effect only if it is merged and synced, which is not authorised.

3.2 Database failure behaviour (new). If the lookup itself fails, the request is refused with `503 SESSION_CHECK_UNAVAILABLE` and is logged. It never falls back to the token. Tested by revoking read access to `users` from the runtime role (503 for an ordinary user and a Company Admin, recovery on the next request without restart) and by terminating every runtime database connection (first request 503 in one run, all 200 in another, recovery within one request in both).

3.3 Redis-restart gap, closed for active flag and role. With Redis restarted and its markers and deny-list lost, a deactivated user is refused with `401 ACCOUNT_INACTIVE` for each of the 12 seeded roles. A demotion between two non-privileged roles is applied from the database even with a stale elevated claim in the token. With Redis completely stopped the result is the same. The same ordinary-user deactivation in `privileged` mode remains unstopped after a Redis restart, which is the gap `all` closes (kept as a contrast test).

3.4 What it does not close. First, the token claim `pendingApproval` is not refreshed by this check, so a newly approved user with an older token waits for the next refresh (availability only, at most 15 minutes). Second, the `TOKEN_STALE` forced refresh depends on Redis and is lost on restart, but since the role now comes from the database this affects convenience, not authority. Third, socket disconnection on invalidation is an in-process event, unaffected by Redis but limited to one API instance (R4).

3.5 Performance, measured locally on one machine (disposable PostgreSQL 16 and Redis 7 over loopback). These are not production figures; production latency to the database is higher and a database round trip is added to every request.

| Measurement | off | privileged | all |
|---|---|---|---|
| Sequential, 300 requests, ordinary user, p50 | 1.14 ms | 1.10 ms | 1.46 ms |
| Sequential p95 | 2.83 ms | 2.34 ms | 4.99 ms |
| Sequential p99 | 5.72 ms | 5.34 ms | 14.50 ms |
| 200 simultaneous requests, pool of 6 connections, total | 78 ms | not run | 309 ms |

3.6 Reading the numbers. The check costs about 0.3 ms at the median locally, one extra transaction per request (it opens a transaction, sets the tenant, reads one row). Under heavy concurrency the cost is pool contention: the same 200 requests took about four times as long with the check. Production's pool is 20 connections (`database.module.ts`), so contention should be lower than in this test, but the effect must be watched during the observation window (connection count, p95 latency, 503 rate). If it proves material, the two sensible options are a single-statement lookup that avoids the explicit transaction, or a very short in-process cache; both weaken immediacy and need your decision. Neither is implemented.

3.7 Mutation controls. Making `all` skip the database check fails 19 of the 27 new section tests; making the failure path throw a plain error fails the two fail-closed tests.

## 4. Verification summary (this session)

4.1 API suite with the real-PostgreSQL matrix enabled: 133 suites, 1,793 tests, all pass (the Phase 2 report had 132 suites and 1,731). Without the database variables: the 218 matrix tests are skipped and the rest pass.

4.2 TypeScript check, ESLint (zero warnings allowed) and the Nest build all pass for the API.

4.3 Web, agent and mobile were not touched in this session; their results are as in the Phase 2 report.

4.4 Assertions changed. No assertion was weakened to obtain a pass; four changes follow directly from your decisions and are listed so they can be reviewed. (a) Matrix section 3: the check that the audit route carries `@Roles(company_admin, engineering_manager)` is replaced by a check that it uses the new guard and no weight-based role. (b) The three tests that documented Chairman, General Manager and Operations Manager being refused now assert they are authorised. (c) The test that a Technical Director with a membership reaches the audit log now asserts 403. (d) In `session-invalidation.spec.ts` one test that exercised the default mode now sets `mode=privileged` explicitly; its assertions are unchanged, and two new tests cover the new default and the fail-closed path. Section 7 of the matrix still runs in `privileged` mode on purpose, because it documents the fallback and its known gap.

4.5 Concurrency note: running two copies of the matrix at once against one scratch database fails tests spuriously (shared Redis port and shared tables). An earlier run showed 47 failures for exactly that reason; the clean single run is the one recorded above.

## 5. Unresolved-risk register

| ID | Risk | Status | Next step |
|---|---|---|---|
| R1 | Webhooks are not project-scoped: a company's webhooks fire for its events regardless of project | Open, accepted out of Phase 2 scope | Separate design and approval |
| R2 | Redis restart behaviour: markers and deny-list are lost on a non-persistent restart; `TOKEN_STALE` forcing is not guaranteed | Reduced by D4 (active flag and role now read from the database). Residual: `pendingApproval` claim and forced refresh | Confirm the production Redis persistence setting; decide whether to persist |
| R3 | Deactivation errors after the database change if the Redis deny-list write fails (observed again: "Stream isn't writeable") | Open. The change sticks and refresh tokens are revoked, but the administrator sees an error | Make the deny-list write best-effort and log it, after approval |
| R4 | Socket invalidation is an in-process event: with more than one API instance, a session change on one does not disconnect sockets on another | Open (production runs one instance today) | Redis pub/sub or similar before scaling out |
| R5 | Super Admin chat bypass: Super Admin can read direct messages | Open | Owner policy decision |
| R6 | Real-device testing of web, desktop and mobile clients against 401 and 403 handling | Open. Client logic is unit tested; no physical device was used | Owner or tester on real devices after R1 is live in a non-production environment |
| R7 | Production database role isolation (non-superuser, non-owner, non-BYPASSRLS runtime role) cannot be proven from the repository | Open until the owner returns the output of the verification scripts | `prod-verification/01`, section 6 of the deployment plan |
| R8 | Eighteen tenant policies lack the empty-setting guard; three tables have RLS enabled but not forced; the BYPASSRLS role `app_bypass_rls` may exist with `app_user` as a member | New, from running the checks on the local baseline. Fails closed (availability), but the role membership would be a bypass if it exists in production | Settled by scripts 01 sections A2, A3, B1, B3; a corrective migration only after the owner has seen production output |
| R9 | Merging the branch as it stands applies 106 and 107 together in one deploy | New. Confirmed from the runner source. | Release split and controls in the deployment plan |
| R10 | API keys: no expiry, no revocation when the creator leaves, legacy keys company-wide in `log` mode | Open. Plan delivered. | Owner approval of the lifecycle plan |
| R11 | Mode `all` adds a database round trip to every request and fails closed with 503 when the lookup fails | New, accepted by D4 | Observation window: connection count, p95, 503 rate |
| R12 | `PROJECT_ACCESS_MODE` and `API_KEY_PROJECT_SCOPE_MODE` are still `log` by default; no enforcement is live | Intended | Seven working days of log review before any enforce flip |

## 6. Implementation plan and sequence

6.1 Work already done locally and ready for review: Phase 1, 1B, W1 to W6, the three verification fixes, the audit and freshness decisions, the matrix and client tests, the reports.

6.2 Next, in order. Every step needs the stated approval.

6.2.1 Owner runs the three read-only scripts in `docs/security/prod-verification/` and returns the output. I compare it with the local baseline and report R7 and R8 findings. No credential is given to me.

6.2.2 Gate A: approve release R1 and the single execution of 106, or ask for changes first. R1 is rebuilt cleanly and re-verified before any merge.

6.2.3 Observation window of at least seven working days in log mode; then a separate approval to change `PROJECT_ACCESS_MODE` to enforce.

6.2.4 Gate B: R2 with W6 and 107, after a read-only inventory of existing API keys.

6.2.5 Gate C: API-key lifecycle release with a new migration 108, after you answer the questions in the lifecycle plan.

6.3 Controls against accidental execution of 106 (never merge this branch itself; branch protection; manual deploys during rollout; an optional runner ceiling) are in section 7.4 of the deployment plan. The pre-deploy command is unchanged.

## 7. Decisions needed from you now

7.1 Approve, change or reject the API-key lifecycle plan, answering Q1 to Q6 in that document.

7.2 Run the three read-only scripts and return the output, or tell me to wait.

7.3 Choose whether the production pool and latency findings in 3.6 are acceptable as the basis for Gate A, or whether to add the single-statement lookup first.

7.4 Decide R5 (Super Admin chat bypass) and R3 (deactivation error when Redis is down), both small policy questions.

## 8. Files and commits in this session

8.1 Commits: `99fa601` (audit guard and tests), `faca2f8` (freshness default, fail closed, tests). The documentation and scripts below are committed together after review.

8.2 Code: `common/guards/all-projects-role.guard.ts` (new), `modules/audit/audit.controller.ts`, `common/guards/session-freshness.guard.ts`, `config/app.config.ts`.

8.3 Tests: `all-projects-role.guard.spec.ts` (19, new), `session-invalidation.spec.ts` (two added, one re-pointed), `phase2-matrix.pg.spec.ts` (section 3 rewritten, section 10 added; 177 to 218 tests).

8.4 Configuration, local files only: `render.yaml` and `apps/api/.env.example` (`SESSION_FRESHNESS_DB_CHECK=all`).

8.5 Documents: this record, `M4OS_API_KEY_LIFECYCLE_PLAN.md`, `M4OS_MIGRATION_AND_DEPLOYMENT_PLAN.md`, `prod-verification/01_runtime_role_and_rls.sql`, `02_schema_fingerprint.sql`, `03_migration_state.sql`, `rollback/106_down.sql` (not authorised to run).

8.6 Local only and unpublished: branch `analysis/r1-without-107` (tip `7c53c6a`), evidence that a release with 106 but without 107 builds and passes (131 suites, 1,568 tests, type check clean). Disposable databases `m4os_scratch_authz`, `m4os_scratch_m107` and `m4os_scratch_baseline105` on the local scratch cluster.
