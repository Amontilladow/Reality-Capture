# M4OS Security Remediation, Phase 2: Verification Report

Branch: `security/remediation-phase-2` (local only). Base: `main` at `76602ba`. Date: 3 December 2026.
Status: **verification complete locally; nothing pushed, merged, deployed or changed in production. Awaiting your separate approval.**

---

## 1. Summary

1.1 All six Phase 2 work items are implemented and committed, and verified end to end against a real PostgreSQL 16 database (as the RLS-subject `app_user` role), a real Redis 7 server and real socket.io connections. All 1,731 API tests pass (1,554 in the default run plus 177 database-backed matrix tests). Web, agent and mobile suites, type checks, lint, and the API and web builds pass.

1.2 The verification found **three defects that were already in the code** and that mocked unit tests could not see. All three are fixed in separate commits: a role change or deactivation through `PATCH /users/:id` returned HTTP 500; a Redis outage stalled every authenticated request by 10 to 40 seconds; and the Public API key lookup could fail with HTTP 500 under normal connection reuse. Section 9 gives details. I need your confirmation on the first one, because it changes code outside the original list.

1.3 Three owner decisions have surfaced from the evidence (Section 10): the audit endpoint refuses Chairman, General Manager and Operations Manager; API keys outlive their creators; and a Redis restart forgets pending invalidations.

1.4 **Nothing here proves production is secure.** Everything in this report is local verification (Section 12). Production database role, production Redis and the live Render environment were never contacted.

---

## 2. Authorisation and limits observed

2.1 Not done, per your instruction: no push, merge, PR, deploy, Render change, GitHub setting change, credential rotation, or production connection. Migration **106 was never run anywhere**. Migration 107 was run only against disposable local databases with synthetic data (`m4os_scratch_authz`, `m4os_scratch_m107`).

2.2 No tool or dependency was installed. `socket.io-client`, used by the socket tests, is already a dependency of `apps/web` and is resolved from there. No `package.json` or lockfile change occurs in Phase 2.

---

## 3. Commits and work-item mapping

Phase 1 and 1B commits (`0f83754`, `fbce2c5`) are the starting point for Phase 2 and are listed for completeness.

| Commit | Work item | What it contains |
|---|---|---|
| `0f83754` | Phase 1 | Project access policy, storage ownership, invite-only registration, dependency bumps |
| `fbce2c5` | Phase 1B | Company Admin policy, risk project binding, read-only storage audit |
| `e65375e` | W1, W2 | Audit route protected (`company_admin` or `engineering_manager`); central project UUID validation returning 400 (`ProjectIdFormatGuard`) |
| `6e1d867`, `eb40cb1` | W3 | Access check on project ids from `/me` (workspace), `POST /messages`, workforce attribution; second commit is typings only |
| `c279303` | W4 | Immediate session invalidation: Redis marker, `SessionFreshnessGuard`, user and project events, chat socket disconnect |
| `7afbd8b` | W5 | Project chat and project email follow the approved all-projects policy |
| `52729b2` | W6 | Project-level API-key scopes, migration 107, web UI |
| `0946d29` | Fix (verification) | Untyped NULL parameter in `UsersService.update`; invalidation ordering |
| `4cb35aa` | Fix (verification) | Fail-fast Redis clients |
| `8ec7218` | Fix (verification) | Migration 107 hardens the `api_keys` RLS policy; rollback safety; UUID check on `DELETE /api-keys/:id` |
| `1e93312` | Tests | 173 database-backed matrix tests plus agent, web, mobile client tests (later 177) |
| `537b1cf`, `b89e1e3` | Tests | Spacing-grid fix and lint annotations for the new tests |
| `b7e82d3` | Config and tests | `render.yaml` and `.env.example` defaults (local files); migration 107 verification script |
| `c109dc2` | Tests | Real `AuthService.refresh` tests |
| `3fb4103` | Docs | Rollback guidance corrected; standalone key-revocation script |

Total: 18 commits ahead of `main` (the 18th adds this report to `docs/security/`), 95 files changed. Phase 2 alone (since `fbce2c5`): 48 files, 2,492 additions, 74 deletions.

---

## 4. Test environment and database isolation

4.1 Environment: Linux 6.18, Node 22.23.5, PostgreSQL 16.15, Redis 7.0.15, Jest (API), Vitest 2.1.9 (web), `tsx --test` (agent, mobile).

4.2 Database isolation. A throw-away cluster on `localhost:5432`, databases `m4os_scratch_authz` (matrix) and `m4os_scratch_m107` (migration check), containing migrations 001 to 105 plus 107, never 106. Synthetic data only: two fictional companies, thirteen fictional users, four projects (file `apps/api/test/fixtures/authz-matrix-seed.sql`). The application connects as `app_user`, a non-superuser role subject to RLS (this is how production is designed to run). A separate local superuser, used only to reset fixtures between tests, exists only in the disposable cluster.

4.3 Safety interlocks. The matrix runs only if two environment variables are set, and it throws unless both point at `localhost` and at a database whose name contains `scratch` or `test`. It truncates `companies CASCADE` before each test, so this guard matters. The migration script has the same interlocks. Redis is a private `redis-server` the suite starts on port 6391 and stops and restarts to simulate outages.

4.4 Not mocked in the matrix: HTTP (Express), the guard chain in `app.module.ts` order (`SessionFreshness`, `ProjectIdFormat`, `ProjectAccess`, `Roles`), `ProjectAccessService`, `UsersService`, `ProjectsService`, `ApiKeysService`, `ApiKeysController`, `PublicApiController`, `ApiKeyAuthGuard`, `ApiKeyScopeService`, `ChatService`, `ChatGateway`, `AuthService.refresh`, Postgres RLS, Redis, socket.io. Replaced by test doubles: `JwtAuthGuard` (reproduced as a fake that builds `request.user` from headers and applies the same deny-list check), and `PublicApiService` (a thin double with the same tenant-scoped queries; the real `ProjectsService.findAll` still serves the project listing).

---

## 5. Exact results

| Check | Result |
|---|---|
| API, base `main` | 120 suites, 1,381 tests, all pass |
| API, this branch, default run (no database env) | 132 suites, 1,731 tests: 1,554 pass, **177 skipped** (the matrix), 0 fail |
| API, this branch, with database matrix | 132 suites, **1,731 pass, 0 fail, 0 skipped** (matrix takes about 120 s) |
| Every base test still present and passing | Yes: compared by file and full test name, **0 missing, 0 renamed, 0 failing** |
| Web (Vitest) | 38 files, 212 tests pass (7 added) |
| Agent | 31 pass (5 added) |
| Mobile | 18 pass (6 added) |
| Type check: api, web, agent, mobile | All exit 0 |
| Lint: api | 0 errors, 0 warnings. Web: 0 errors, 3 warnings in files this work does not touch |
| `nest build` | Success (569 files) |
| `vite build` (web) | Success |
| Migration 107 script | All 9 checks pass (Section 8) |
| Mutation controls | Removing the key-scope check: 8 tests fail. Disabling the staleness check: 2 fail. Disabling UUID validation: 3 fail. All restored afterwards |

Matrix tests by area (177): role matrix 63, chat policy 11, audit 16, invalid UUIDs and body/query ids 16, cross-company 6, session invalidation and refresh 14, Redis failure and recovery 8, sockets 10, API-key lifecycle 33.

**Failures met while verifying (all resolved, none hidden):**

| # | Failure | Cause | Resolution |
|---|---|---|---|
| 1 | Every role change or deactivation test: `could not determine data type of parameter` | Existing SQL in `UsersService.update` | Fixed in `0946d29` (Section 9.1) |
| 2 | Every API-key request: HTTP 500, `invalid input syntax for type uuid: ""` | Existing RLS policy on `api_keys` | Fixed in migration 107, `8ec7218` (Section 9.3) |
| 3 | 10 s to 42 s per request with Redis down | ioredis defaults | Fixed in `4cb35aa` (Section 9.2) |
| 4 | Redis recovery test failed after fix 3 | Reconnect backoff longer than the test's wait | Reconnect now within 1 s; test waits 2.5 s |
| 5 | One test expected 400 for an omitted body project id | My expectation was wrong: the field is optional by design | Test corrected, behaviour unchanged |
| 6 | Web design-rules test: 5 spacing violations | My new API-key page used off-grid spacing | Fixed in `537b1cf` |
| 7 | Lint: 44 `no-explicit-any` errors | New specs used loosely typed test doubles | File-level annotation, `b89e1e3` |
| 8 | Redis readiness probe in the suite | Reused a failed client | Replaced with a socket probe |

---

## 6. Test and assertion comparison against the base branch

6.1 **Phase 2 changed, removed or skipped no existing test or assertion.** Comparing `fbce2c5` to `HEAD`: 0 modified test files, 0 removed lines in any existing test file.

6.2 **Phase 1 did modify six existing specs** (reported in the Phase 1 report; repeated here because you asked for every change since the base). 28 lines were replaced; assertion counts did not fall in any file.

| File | Assertions base to now | What changed |
|---|---|---|
| `documents.service.spec.ts` | 29 to 36 | Mock sequence extended for the new "key already registered" lookup; 7 assertions added |
| `qaqc.service.spec.ts` | 69 to 69 | Fixture storage key `k1` replaced by a tenant-prefixed key; expectations identical. The assertion `deleteIfExists` called with `'k1'` now names the same key in its new form |
| `rfis.service.spec.ts` | 128 to 128 | Same fixture-key change, including one `toHaveBeenCalledWith` argument |
| `site-drawing-import.service.spec.ts` | 32 to 32 | One fixture key |
| `site-drawings.service.spec.ts` | 82 to 86 | Fixture keys, `toHaveBeenCalledWith` arguments, 4 assertions added |
| `tenancy.service.spec.ts` | 7 to 22 | Import line extended; 15 assertions added |

These were required because Phase 1 made the services reject storage keys not owned by the caller's company and project. Each edit renames an input to a valid key; none relaxes an expectation. You may wish to inspect them; `git diff main fbce2c5 -- '*.spec.ts'` shows them.

6.3 **Test files touched across the branch: 23** (6 modified in Phase 1, 17 added). Added: 12 API specs (including the matrix), 1 fixture, 1 script, and 3 client tests (agent, web, mobile). The full list is produced by `git diff --name-status main HEAD`.

6.4 **Skipped.** Only one skip mechanism exists in the branch: the matrix uses `describe.skip` when the two database variables are absent (177 tests, shown as skipped in a default run). No `.only`, `.todo`, `xit` or similar was added.

---

## 7. Role and permission matrix (observed, enforce mode, real database)

Own-company projects: A1 (assigned to the Project Manager and the project member), A2 (no assignment), A3 (grant only). B1 belongs to another company.

| Profile | A1 | A2 | A3 | B1 (other company) | Project chat | Audit log of a project |
|---|---|---|---|---|---|---|
| Super Admin | 200 | 200 | 200 | no data | all own-company projects | 200 |
| Company Admin | 200 | 200 | 200 | no data | all | 200 |
| Engineering Manager | 200 | 200 | 200 | no data | all | 200 |
| Chairman | 200 | 200 | 200 | no data | all | **403 INSUFFICIENT_ROLE** |
| General Manager | 200 | 200 | 200 | no data | all | **403 INSUFFICIENT_ROLE** |
| Operations Manager | 200 | 200 | 200 | no data | all | **403 INSUFFICIENT_ROLE** |
| Technical Director | 403 | 403 | 403 | 403 | membership or grant only | 403 without a link; 200 with membership, that project only |
| Project Director | 403 | 403 | 403 | 403 | membership or grant only | 403 without a link |
| BIM Manager | 403 | 403 | 403 | 403 | membership or grant only | 403 without a link |
| Project Manager (member of A1) | 200 | 403 | 403 | 403 | A1 only | not tested with a link |
| Project member (A1) | 200 | 403 | 403 | 403 | A1 only | not tested with a link |
| Ordinary employee with grant on A3 | 403 | 403 | 200 | 403 | A3 only | not tested with a link |
| Company B administrator | no data | no data | no data | own data | own company only | not applicable |

7.1 "No data" means the request is allowed by role but returns zero rows because RLS and the company filter hide the other company's records. This was also proven with the project guard switched off entirely.

7.2 Technical Director, Project Director and BIM Manager each gain access only by explicit membership or grant, and only to that project (tested for HTTP, chat and body/query ids). They are not in `ALL_PROJECTS_ACCESS_ROLES`; a test pins the exact nine-role list.

7.3 Body and query project ids: ordinary users are refused for unlinked projects (403) and for well-formed unknown ids (403); all-projects roles get 404 `PROJECT_NOT_FOUND` for another company's project; malformed ids get 400 in `enforce`, `log` and `off` modes alike.

7.4 Code list note. The code keeps nine roles: your six plus the MEP and civil variants of General Manager and Operations Manager (`mep_general_manager`, `civil_operations_manager`, `mep_operations_manager`). Your decision of 3 December named six. See 10.5.

---

## 8. Session invalidation, Redis behaviour and API-key migration

### 8.1 Session invalidation (all tested with real services)

| Event | Result |
|---|---|
| Role change (`PATCH /users/:id`) | Old access token gets 401 `TOKEN_STALE` on its next request; a token from a refresh carries the new role and is accepted |
| Deactivation (`update` and `deactivate`) | Refresh tokens revoked in the database; old and new access tokens refused (401); refresh refused; live socket disconnected and cannot reconnect |
| Membership removal and permission revocation | Effective on the very next request (the check reads the database each time); live socket leaves the project room |
| Privileged user (all-projects role) demoted or deactivated directly in the database | The guard's database check applies the current role or refuses with 401 `ACCOUNT_INACTIVE`, with no dependency on Redis |
| Refresh | Re-reads role and active flag from the database; tokens rotate (second use of an old refresh token refused); deactivated user or company refused |
| One user invalidated | No effect on any other user |
| Chat socket after a role change | Server disconnects the live socket; reconnecting with a freshly issued token succeeds (a token issued before the change is refused at connect). Deactivated users cannot reconnect at all. Removing a membership keeps the socket but removes it from that project's room |

### 8.1a Web, desktop agent and mobile handling of 401 and 403 (run against fake servers, no network)

All three clients behave identically in the tests: a 401 (the new `TOKEN_STALE` included) triggers exactly one refresh and one retry with the new token, and the caller sees success; several simultaneous 401s share one refresh; a refresh that is refused (deactivated user) rejects the request, and the web client also clears its session; a 401 that persists after a successful refresh is not retried again (no loop); a 403 `PROJECT_ACCESS_DENIED` or a 400 `INVALID_PROJECT_ID` causes no refresh, keeps the user signed in and surfaces the error with its code. The web and mobile clients never retry `/auth/` routes; the desktop agent client retries every 401 once, including auth routes (existing behaviour, harmless). The desktop agent's `isForbidden()` helper recognises the 403. The mobile client was loaded with its native modules replaced by inert stubs.

### 8.2 Redis unavailable and recovery (measured)

| Situation | Behaviour |
|---|---|
| Role change while Redis is down | Succeeds in 22 ms; the Redis write is skipped and logged; live sockets are still disconnected (in-process event) |
| Protected request while Redis is down | Fails open (allowed), answered in 22 ms. Before `4cb35aa` the same request took 10.2 s with only the old deny-list client unfixed, and 42.7 s with both clients on library defaults |
| Demoted or deactivated **privileged** user, Redis down | Still stopped, by the database check |
| Deactivated **ordinary** user holding a valid token, Redis down | **Not stopped** until the access token expires (at most 15 minutes). Refresh tokens are already revoked in the database. Documented gap (10.3) |
| Deactivating through `PATCH` with Redis down | Database change and refresh-token revocation are made, then the deny-list write fails and the request returns an error although the account is deactivated (existing behaviour, 10.4) |
| Recovery | Reconnects within 1 s of Redis returning; new invalidations take effect again without restarting the API (tested) |
| Redis restarts without persistence | Pending markers are lost: older tokens are no longer stale (tested, 10.3) |

### 8.3 API-key lifecycle (33 tests) and legacy migration strategy

8.3.1 New keys: `projectIds` is required, non-empty, UUIDs only (400 otherwise, nothing created); other-company or mixed project lists are rejected with `INVALID_PROJECTS` and no partial rows remain; only `company_admin` or higher may create keys.

8.3.2 Scoped keys are enforced **always**, whatever the legacy-mode setting: allowed project 200; any other project of the company, another company's project, or an unknown project gives 403 `API_KEY_PROJECT_NOT_ALLOWED`; the project list contains only the key's projects; a scoped key with no projects reaches nothing; a key inserted without naming `project_access` defaults to `scoped` and fails closed.

8.3.3 Legacy keys (every key existing when 107 runs, backfilled `legacy_all`): `log` mode (default) behaves as today and logs each use; `enforce` returns 403 `API_KEY_PROJECT_SCOPE_REQUIRED` on every project-level route and on the project list; `off` allows silently; any unknown value behaves as `log`. Company isolation still holds for legacy keys (another company's project returns no data).

8.3.4 Conversion: `PUT /api-keys/:id/projects` makes a legacy key scoped; **the secret does not change**, so the integration keeps working but only for the chosen projects. A failed conversion (empty list, malformed id, another company's project) leaves the key untouched. Another company's administrator gets 404; a non-administrator gets 403.

8.3.5 Revocation: the key stops at once (401); converting or revoking an already revoked key gives 404. **Expiry does not exist** in the data model (no `expires_at` column; a test records this). Deactivating or demoting the user who created a key does **not** affect the key (both recorded as known gaps).

8.3.6 Recommended rollout: (1) deploy with `API_KEY_PROJECT_SCOPE_MODE=log`; (2) during the observation period, collect the log line `Legacy company-wide API key used on a project-level route` to list which keys are actually used and on which routes; (3) with each integration owner, assign projects through the settings page ("Assign projects"); (4) when no legacy key appears in the logs, switch to `enforce`. Unused legacy keys should be revoked rather than converted.

### 8.4 Migration 107 (script `apps/api/test/scripts/verify-migration-107.sh`)

Built a fresh database from migrations 001 to 105, inserted two pre-107 keys, applied 107 twice (idempotent), and verified: pre-existing keys become `legacy_all`; the new default is `scoped`; an invalid value is rejected; RLS is enabled and forced on `api_key_projects`; the `api_keys` policy is hardened; the rollback revokes scoped keys, removes the column and table and restores the original policy; re-applying keeps legacy keys intact. All checks passed.

---

## 9. Defects found during verification and fixed

9.1 **`PATCH /users/:id` fails when `onboardingCompleted` is omitted** (`0946d29`). The existing statement uses `${dto.onboardingCompleted ?? null} IS NOT NULL`. PostgreSQL cannot type a NULL parameter used only there and answers "could not determine data type of parameter". I reproduced it outside the application. Consequence: every role change or deactivation through this endpoint returns HTTP 500 unless the request also sends `onboardingCompleted`. The unit tests use a mocked database and passed. **I added a `::boolean` cast, which is a one-token change in code outside the Phase 2 list.** I could not confirm whether production already behaves this way (production PostgreSQL version unknown, and the web client may always send the field). Please confirm you accept this fix. Without it, the new invalidation on role change and deactivation cannot be exercised through this endpoint.

9.2 **Redis outage stalled the whole API** (`4cb35aa`). The existing deny-list client (`SessionRevocationService`) uses ioredis defaults, so each command waits for about twenty reconnect attempts (roughly ten seconds) before it fails open. That check runs on every authenticated request. Phase 2 added a second Redis check, doubling or tripling the stall (measured 42.7 s). Both clients now fail fast (no offline queue, 1 s command timeout, reconnect within 1 s). The fail-open outcome is unchanged; only the wait is removed (22 ms measured). This edits an existing file; please confirm.

9.3 **`api_keys` RLS policy could fail the Public API key lookup** (`8ec7218`, inside migration 107). The policy from migration 056 casts the company setting to `uuid` with no guard. The key lookup runs under the system-bypass flag on a pooled connection whose company setting is an empty string after earlier tenant work; PostgreSQL can evaluate the unguarded policy first and raise HTTP 500. Migration 107 now replaces it with the guarded form already used since migration 052 (identical when a company is set; no rows instead of an error when it is not). Until 107 is applied in production, Public API requests remain exposed to this intermittent failure.

9.4 Smaller fixes: `DELETE /api-keys/:id` validates the id as a UUID (previously a database error); deactivation now records the in-process invalidation before the Redis deny-list write, so sockets are dropped even if that write fails; the rollback script and its header were corrected (10.6).

---

## 10. Limitations, unresolved risks and owner decisions

10.1 **Audit endpoint and your approved roles.** The role check is a minimum-weight comparison. Chairman (15), General Manager (14) and Operations Manager (13) weigh less than Engineering Manager (70), so these three approved all-projects roles can reach a project but are refused its audit log (403). Technical Director weighs 80 and would pass the role check, but the project check still stops him without a membership. Decision needed: leave as is, or add the three roles to the audit endpoint.

10.2 **API keys outlive their creators and have no expiry.** Deactivating or demoting the creator does not touch the key. Decision needed: whether to revoke keys on creator deactivation, and whether to add an expiry.

10.3 **Redis limitations.** (a) With Redis down, a deactivated ordinary user's existing access token works for up to 15 minutes. Setting `SESSION_FRESHNESS_DB_CHECK=all` closes this at the cost of one primary-key lookup per request; I recommend it only if you consider the window unacceptable. (b) A Redis restart without persistence forgets pending invalidations (the same window). (c) The system continues to fail open by design; failing closed would lock everyone out during a Redis blip.

10.4 `PATCH /users/:id` with `isActive:false` returns an error when the Redis deny-list write fails, although the deactivation has been applied. Existing behaviour, not changed.

10.5 **Nine versus six roles.** Whether the MEP and civil General Manager and Operations Manager variants stay in the all-projects list is still open.

10.6 **Rollback hazard found.** Code that predates 107 treats every key as company-wide, so rolling back the application alone would widen scoped keys. Section 11 covers this.

10.7 **Webhooks are out of scope.** Webhook endpoints deliver company events and are not project-scoped. This remains an unaddressed path to project data. Recommend a follow-up.

10.8 **Single API instance assumed.** Socket disconnection on invalidation uses an in-process event. If the API is scaled out, it must move to Redis pub/sub.

10.9 **Compatibility.** `POST /api-keys` now requires `projectIds`; any script that creates keys with only a name gets 400, and a stale cached web bundle shows the same error until reloaded. Tokens issued before a role change get one extra 401 and refresh (all three clients handle this; tested). Privileged roles incur one database lookup per request.

10.10 **Not verified.** Real behaviour of the mobile app on a device, the desktop agent's behaviour when its refresh token is also refused (the request is rejected; the loop's reaction was not tested), browsers' behaviour, production database role, production Redis, the live environment variable `PROJECT_ACCESS_MODE`, and production load.

10.11 **Open items from earlier phases still apply**: the `tar` 7, `nodemailer`, `xlsx` and other major upgrades awaiting approval; the read-only storage audit; the super-admin DM bypass in chat; chat unread counts for all-projects roles.

---

## 11. Rollback

11.1 **Code (before or after deploy):** revert the merge or redeploy the previous release. **Before the rollback, run `docs/security/rollback/107_revoke_scoped_keys.sql`**, which revokes scoped keys; otherwise old code reads them as company-wide. Legacy keys are untouched. Owner approval needed.

11.2 **Behaviour without code change:** `PROJECT_ACCESS_MODE=off|log`, `API_KEY_PROJECT_SCOPE_MODE=off|log`, `SESSION_FRESHNESS_DB_CHECK=off` are environment settings and take effect on restart. Scoped keys stay enforced regardless.

11.3 **Migration 107:** `docs/security/rollback/107_down.sql` (outside the migrations directory so the runner never applies it). In one transaction it revokes scoped keys, drops `api_key_projects`, restores the original 056 policy, drops the check constraint and the `project_access` column, and removes the `_migrations` row. Verified on a disposable database, including re-apply afterwards. It needs separate approval and a backup first, and it deletes the project assignments (data).

11.4 **Forward-fix is preferred over rolling back 107**: the migration is additive and old code ignores it, except for the scoped-key hazard above.

11.5 **Deploy hazard.** Render runs all pending migrations in the API's pre-deploy command on merge to `main`; that would run **106 and 107 together**. Neither has been run on production data. A merge is therefore also an approval to run both. Do you want 106 and 107 approved together, or the pre-deploy command changed first?

---

## 12. Local verification versus production verification

| | Verified locally | Not verified (needs you or a later approved step) |
|---|---|---|
| Authorization logic | Real HTTP, guards, services, database, Redis, sockets, as `app_user` | Production traffic and data |
| RLS isolation | Enforced and tested with a non-owner role | That production's runtime role is `app_user`, not a superuser or table owner. Your read-only check: `SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;` expect `app_user, f, f`; and the forced-RLS query in the project note `database-role-isolation-gap-internal` |
| Migration 107 | Fresh database built from 001 to 105; idempotent; rollback | Production schema drift; behaviour on production-size tables (the change is small and additive) |
| Session invalidation and Redis | Real Redis, killed and restarted | Production Redis settings, persistence, latency |
| Clients | Web interceptor, desktop agent and mobile API client run against fake servers | Real devices and the live API |
| Enforcement | Modes tested | The live `PROJECT_ACCESS_MODE` value (never readable) |

12.1 Deployment strategy as you approved: first deploy in `log` mode; observe at least seven working days; review the logs for `Project access would be denied` and `Legacy company-wide API key used`; resolve legitimate exceptions; then move to `enforce`. Other signals to watch: counts of 401 `TOKEN_STALE` (expected after role changes only), 400 `INVALID_PROJECT_ID`, 403 `PROJECT_ACCESS_DENIED`.

---

## 13. Inspection of the complete diff

13.1 95 files changed against `main`. No `.env`, key, certificate or credential file. The only environment-related file is `apps/api/.env.example` (a template; the added lines contain only mode names and defaults).

13.2 Secret scan of added lines: the only matches are obviously synthetic literals in tests (`test-only-secret`, `a-long-password`). No real hostnames, service identifiers, database URLs, e-mail addresses or tokens. The existing `m4os.com` URLs in `render.yaml` are unchanged context.

13.3 Dependencies: Phase 2 changes no `package.json` or lockfile. The branch's lockfile and workspace overrides come from Phase 1 (same-major patch bumps), reported earlier.

13.4 No `console.log` or `debugger` in application code; no focused tests. The matrix prints three `[redis-down]` timing lines on purpose. Production references: none. `render.yaml` gained two keys at the code defaults (`API_KEY_PROJECT_SCOPE_MODE=log`, `SESSION_FRESHNESS_DB_CHECK=privileged`); this is a local file edit, and it takes effect only if you merge.

13.5 Temporary artefacts removed: the base-branch worktree and test Redis. The scratch databases and a local superuser role remain in the disposable cluster only.

---

## 14. How to reproduce

```
# default run (matrix skipped)
cd apps/api && npx jest

# full matrix against a disposable local database (names must contain scratch or test)
AUTHZ_PG_URL=postgres://app_user:...@localhost:5432/<scratch db> \
AUTHZ_PG_ADMIN_URL=postgres://<local superuser>:...@localhost:5432/<scratch db> \
npx jest src/common/authorization/phase2-matrix.pg.spec.ts

# migration 107 and rollback
PGHOST=localhost PGUSER=<local superuser> PGPASSWORD=... apps/api/test/scripts/verify-migration-107.sh <scratch db>
```

---

## 15. Decisions requested before any push

1. Accept the three existing-code fixes (9.1 to 9.3), or tell me to remove any of them.
2. Audit endpoint for Chairman, General Manager, Operations Manager (10.1).
3. API-key expiry and creator-deactivation policy (10.2).
4. Keep or drop the MEP and civil role variants (10.5).
5. Approval to run migrations 106 and 107 at deploy time, or change the pre-deploy command first (11.5).
6. Whether `SESSION_FRESHNESS_DB_CHECK` should be `all` (10.3).

I have stopped. I will not push, merge, deploy or touch production until you approve.
