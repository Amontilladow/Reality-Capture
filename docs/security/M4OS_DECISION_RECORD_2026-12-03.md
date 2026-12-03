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

## 9. Update: second set of owner decisions (3 December 2026, later)

Branch `security/remediation-phase-2`, 24 commits ahead of `main`. Local only. Nothing pushed, merged or deployed. No production credential or data was used. Migrations 106 and 107 were not executed against anything except as recorded earlier (107 on disposable local databases).

### 9.1 Decisions recorded

| # | Decision | State | Commit |
|---|---|---|---|
| D8 | Audit endpoints stay restricted to the all-projects role list (MEP and civil variants included); Technical Director, Project Director, BIM Manager, Project Managers and ordinary members get no audit access through membership | Re-verified, no code change | `99fa601` |
| D9 | `SESSION_FRESHNESS_DB_CHECK=all` stays the intended setting; single-statement lookup benchmarked with a 20-connection pool; no cache | Implemented and benchmarked | `afd3bb9` |
| D10 | Remove the implicit Super Admin private-DM bypass; private conversations need participant authorisation | Implemented | `de1043b` |
| D11 | A database-committed deactivation returns success even if Redis invalidation fails; log and alert; rely on the database freshness check; test retry and idempotency | Implemented | `de1043b` |

### 9.2 Audit matrix re-verified (D8)

The real `AuditController` runs on real PostgreSQL in 30 tests. The six approved roles are admitted on all three company projects and on the company-wide list. Chairman, General Manager and Operations Manager are admitted. The MEP and civil variants are admitted through the same guard. Technical Director holding a project membership is refused with 403 `INSUFFICIENT_ROLE` (the test inserts the membership first). Project Director, BIM Manager, Project Manager, ordinary members and an employee with a grant are refused on both routes even with a membership. A Company Admin of another company reads none of this company's rows. A demoted Company Admin loses access on the next request.

### 9.3 Single-statement freshness lookup (D9)

9.3.1 Implementation. The guard now issues one statement: it sets the tenant context with `set_config` and reads the user through a `LATERAL` join so the context row exists before the `users` scan and the row-level-security policy applies. It uses one database round trip where the transaction pattern used four. There is no cache.

9.3.2 Correctness checks (real PostgreSQL). Both lookups return identical answers for all 12 seeded users; the new lookup returns nothing for any user under another company's context; after 5,000 lookups none of the pooled connections carries a leftover tenant setting (200 probes across the pool).

9.3.3 Benchmark. Pool of 20 connections (production setting), synthetic users, one machine. Latency was injected with a TCP relay at 1 ms round trip; treat the relay as approximate, because the transaction pattern showed about the same per-request time at 1 ms and 3 ms, which means the relay's timing is coarse. Measure again on a staging database before Gate A.

| Round trip | Requests in flight | Transaction: req/s, p50, p95 | Single: req/s, p50, p95 |
|---|---|---|---|
| none (loopback) | 1 | 1,722 / 0.49 ms / 1.07 ms | 7,768 / 0.13 ms / 0.18 ms |
| none | 20 | 1,953 / 6.0 ms / 15.3 ms | 3,327 / 2.2 ms / 10.9 ms |
| none | 200 | 1,992 / 92 ms / 134 ms | 7,430 / 14.8 ms / 111 ms |
| 1 ms | 1 | 88 / 11.2 ms / 13.1 ms | 350 / 2.8 ms / 3.5 ms |
| 1 ms | 20 | 877 / 17.8 ms / 33.2 ms | 2,845 / 4.3 ms / 10.9 ms |
| 1 ms | 100 | 1,010 / 82 ms / 148 ms | 4,648 / 9.9 ms / 69.9 ms |
| 1 ms | 200 | 1,117 / 162 ms / 221 ms | 8,211 / 9.9 ms / 95.8 ms |

9.3.4 Reading. The single statement is about three to seven times faster per request and sustains about seven times the throughput at 200 requests in flight, so the pool-contention concern in section 3.6 is largely removed. The p99 values near 100 ms at 20 or more in flight include the pool opening its connections and are the same for both patterns. No benchmark run produced an error.

9.3.5 Failure and saturation behaviour (guard level, real PostgreSQL, 20-connection pool).

1. Pool saturation: with all 20 connections busy for 1.5 seconds, 100 freshness checks queued and all 100 were then answered correctly (1,433 ms to drain). Nothing was admitted unverified and nothing was lost. The queue is unbounded; a stalled database therefore shows as growing latency until the database statement timeout (60 s in production) turns waiting requests into 503s. A pool queue limit is a possible hardening and is not implemented.
2. Statement timeout: a lookup blocked by a table lock with a 50 ms timeout was refused with 503 `SESSION_CHECK_UNAVAILABLE` after 64 ms.
3. Database unreachable: refused with 503 in 2 ms.
4. Database restart simulated by terminating every runtime connection while idle: both patterns recover fully with no errors.
5. Same termination while 400 requests are in flight (three runs each, standalone probe `apps/api/test/scripts/postgres-kill-probe.js`): the single statement had no hung requests and recovered fully; in one of three runs postgres.js raised unhandled rejections inside the library. The transaction pattern used by every other tenant query left 9 to 11 requests hanging forever and raised an uncaught exception (`Cannot read properties of null (reading 'write')`) in all three runs. This is a pre-existing weakness of the installed postgres.js 3.4.9, not a result of this change; it is logged as R13.

### 9.4 Super Admin DM bypass removed (D10)

`ChatService.canAccessChannel` no longer admits Super Admin to a direct-message channel it does not belong to. Tests: every role (the six approved, Technical Director, Project Director, BIM Manager, Project Manager, civil engineer) is refused as a non-participant and admitted as a participant (unit); on real PostgreSQL Super Admin is refused a DM between two other users, the send is refused with 404 and nothing is stored, every non-participant seeded role is refused, both participants are admitted and a message round-trips, and a company B administrator cannot see company A DM channels.

Side effect to note: the unit test that skipped Super Admin for cross-company project channels no longer skips it, and passes. No break-glass access exists; one needs its own design, approval and audit trail.

### 9.5 Deactivation succeeds when Redis fails (D11)

9.5.1 Implementation. `SessionRevocationService.denyFutureAccess` retries twice (150 ms and 400 ms), never throws, returns whether the entry was written, and on final failure writes one ERROR line containing the stable tag `SECURITY_ALERT[redis-session-invalidation-failed]` and the user id. The session-invalidation service logs the same tag. The repository has no alerting integration, so an alert rule on that exact string must be created in the log platform before rollout (an operations task, not done here).

9.5.2 Tests. Unit: retry then success; three attempts then false with exactly one tagged error line and no throw; repeating the call writes the identical key and value. Real PostgreSQL and Redis with Redis stopped: `UsersService.update` with `isActive:false` resolves, the row is inactive, refresh tokens are revoked, the old token is refused with 401 `ACCOUNT_INACTIVE` and the tagged error is logged; `UsersService.deactivate` resolves with its success message and is enforced from the database; repeating either path while Redis is still down resolves again and changes nothing; after Redis returns, repeating the deactivation writes the deny-list entry and the user stays refused; a role change with Redis down resolves and the new role applies from the database; and a database failure during deactivation still raises an error with the user left active.

9.5.3 Retry and idempotency. The Redis write is idempotent (same key and value), so repeating the deactivation is the retry mechanism. There is no background job that retries by itself; the database freshness check makes that unnecessary for security, and the deny-list entry is only a second layer.

9.5.4 Mutation control. Making `denyFutureAccess` rethrow fails 4 of the 6 new Redis-down tests.

### 9.6 Changed assertions in this round

No assertion was weakened. Changes that follow from your decisions: the matrix test that only recorded a rejected deactivation now asserts it resolves; the cross-company project-channel unit test no longer skips Super Admin; the freshness unit-test double for the lookup moved from `db.withTenant` to `db.query` (assertions unchanged).

### 9.7 Verification (local)

API: 133 suites passed, 1 skipped (the opt-in benchmark), 1,838 tests passed, 6 skipped (the benchmark), with the real-PostgreSQL matrix enabled; type check, ESLint with zero warnings allowed, and the Nest build pass. Web, agent and mobile were not touched. Running two copies of the matrix against the same scratch database fails spuriously and must not be done.

### 9.8 Risk register changes

| ID | Change |
|---|---|
| R3 | Closed by D11. Deactivation reports success; the Redis failure is logged with an alert tag. Residual: the alert rule must exist in the log platform. |
| R5 | Closed by D10 for private conversations. Break-glass access remains unbuilt by design. |
| R11 | Re-measured: with the single statement the per-request cost is small at every concurrency tested. Production latency to the database must still be measured on staging. |
| R13 | New. postgres.js 3.4.9 hangs requests and raises uncaught exceptions when connections are terminated while transactions are in flight (reproduced three of three times under load; clean when connections are idle). Affects every `withTenant` call. A database failover or maintenance restart during traffic could crash the API process and hang requests. Not fixed. Needs a decision on testing a newer postgres.js release (a dependency change) or adding a process-level handler. |
| R14 | New. The pool wait queue is unbounded; a stalled database produces rising latency until the 60 s statement timeout. |

Remaining open from before: R1 webhooks, R2 Redis restart (reduced), R4 multi-instance socket invalidation, R6 real-device testing, R7 and R8 production role and RLS evidence, R9 release split, R10 API-key lifecycle, R12 log-mode defaults.

### 9.9 The six API-key questions (exact wording, from `M4OS_API_KEY_LIFECYCLE_PLAN.md` section 8)

Q1 Confirm that the owner of a key is its creator by default and may be transferred only to an active Company Admin or Super Admin.

Q2 Is a maximum validity longer than 365 days ever allowed (for example 730 days with a stated reason), or is 365 the ceiling?

Q3 Confirm the rotation overlap defaults (72 hours default, 30 days maximum).

Q4 Confirm that no sunset date is set for legacy keys in this rollout, and that a sunset (section 3.11.4 of the plan) will come back to you as a separate decision.

Q5 Who may transfer ownership: Super Admin and Company Admin (proposed), or Super Admin only.

Q6 Approve a new migration 108 and its place in a third release, after 107.

Recommended answers, for your decision: Q1 yes. Q2 365 is the ceiling; a longer period needs a recorded exception from you. Q3 yes. Q4 yes. Q5 Super Admin and Company Admin, because a Company Admin already administers keys and a transfer within the company is no wider than that. Q6 yes, as a separate migration approved by name at Gate C.

### 9.10 Production verification scripts: complete source for review

Per your instruction nothing is to be run until you have reviewed the source. The three scripts are attached in full: `prod-verification/01_runtime_role_and_rls.sql`, `02_schema_fingerprint.sql`, `03_migration_state.sql`. Properties to check on review: each opens `BEGIN READ ONLY` and ends in `ROLLBACK`; they contain only `SELECT`, `\echo` and `WITH` statements; they read catalog metadata, `_migrations` filenames and timestamps, and (script 01 section D only) two row counts of `companies` that return 0 when row-level security is working; they read no application rows, tokens, keys or personal data; they take no credential and write nothing. Script 01 is run with the runtime credential.

## 10. Update: third set of owner decisions (3 December 2026, 11:14)

10.1 Accepted as intended local behaviour (not authorised for push, merge, deployment or migration): the audit role list including MEP and civil variants; the single-statement, no-cache freshness lookup; participant-only private DMs for every role including Super Admin; successful deactivation when Redis fails, with retries and the alert tag.

10.2 R13 is a release blocker. Evidence in `M4OS_R13_DRIVER_COMPARISON.md`: reproduced on 3.4.9 and on 3.4.10; 4.0.0, 4.1.1 and 4.2.0 pass every scenario (bounded failure, no process-level event, recovery, no tenant leak). Full suite on 4.2.0 in a scratch copy equals the baseline. ESM-only driver needs a jest change. No dependency changed; no process-level handler added. Waiting for your review.

10.3 API-key lifecycle: Q1 to Q6 approved as recommended; plan and test matrix LC-01 to LC-24 added to `M4OS_API_KEY_LIFECYCLE_PLAN.md` (sections 9 and 10). Plan only; migration 108 not written or run. One new design point for your confirmation: the exception mechanism for validity above 365 days (plan 9.3).

10.4 Production verification scripts: not executed. Full source supplied for review; execution needs separate approval.

10.5 Alert: definition, severity, destination options, owner and delivery test in `M4OS_REDIS_ALERT_DEFINITION.md`; tag pinned by a unit test. Destination and owner names need your input.

10.6 Risk register: R13 is now a release blocker with a candidate fix and open compatibility items; R4 and the alert rule remain open.

## 11. Update: fourth set of owner decisions (3 December 2026, 11:33)

11.1 R13: postgres.js 4.2.0 approved as a candidate for local validation only. Evidence extended (`M4OS_R13_DRIVER_COMPARISON.md` sections 7 and 8): fresh-database runner tests, compiled pre-deploy runner, failure-stop behaviour, real PostgreSQL service restart under 60 in-flight API transactions (3.4.9 failed 4 of 4; 4.2.0 passed 6 of 6), behaviour probe (24 of 25 identical; one Date difference unreachable in this schema), release notes, Render runtime read from repository files only. No dependency changed. Rollback plan written for separate approval.
11.2 API-key lifecycle: 365-day maximum; Super Admin exception only, with written reason and approval reference stored on the key and in the append-only audit trail; Company Admin cannot grant it. Plan sections 9.3 and test rows LC-03 to LC-03e and LC-25 updated. Migration 108 not written. One owner confirmation requested: an absolute ceiling of 1,825 days even with an exception.
11.3 Redis alert: approved in principle; no integration created, nothing sent; waiting for platform, channel, owner and deputy.
11.4 Production verification scripts revised (revision 2), still NOT APPROVED FOR EXECUTION: 01 covers partitioned tables and partitions, corrects the A1 expectation, labels B3 an indicator, drops PostgreSQL 16-only columns; 02 is extended and documented as a structural fingerprint with an explicit list of what it does not cover; 03 reconciles two manifests (applied and pending) against the repository files with a generator and checker (`migration-manifest.sh`). Local output in `prod-verification/LOCAL_TEST_OUTPUT_2026-12-03.txt`.
11.5 Observation: the restart test and the freshness lookup change confirm that the transaction path, not the single statement, is what R13 endangers.
