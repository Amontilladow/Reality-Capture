# R13: postgres.js connection-kill failure, driver comparison (local evidence, 3 December 2026)

Status: evidence for owner review (first version 3 Dec 11:00; extended 3 Dec 12:00 after the owner approved 4.2.0 as a candidate for local validation only). No dependency in the repository has been changed. Driver versions were installed only in an isolated directory outside the repository (npm aliases). No production credential or data was used.

## 1. Method
1.1 Harness: `apps/api/test/scripts/r13-driver-harness.mjs`, hard-wired to the local scratch database `m4os_scratch_authz`, run as a fresh Node process per case. The pool matches production (max 20, idle_timeout 30, connect_timeout 10).
1.2 Patterns: `tx` is the `withTenant` shape (BEGIN, set_config, SELECT, COMMIT through `sql.begin`); `single` is the new single-statement freshness lookup.
1.3 Scenarios: `idle` (100 queries, then all backends terminated, then recovery); `load` (400 queries in flight alternating two tenants, all backends terminated 20 ms in); `cycles` (three load rounds in one process).
1.4 Pass criteria, all required: no request left pending beyond 8 s (bounded failure); zero `unhandledRejection` and zero `uncaughtException` (either is a failure); the process survives; 50 of 50 requests after 1.5 s succeed (pool recovery) and each sees its own tenant value (no mismatch); 100 context-free reads after recovery never see a tenant value (no leak across reconnection).

## 2. Results (36 cases; hung = requests never settled)
| Driver | Pattern | Idle | Load | Cycles |
|---|---|---|---|---|
| 3.4.9 (installed) | tx | PASS | FAIL: 6 to 9 hung, uncaught exception | FAIL: 31 hung, 15 of 150 post-recovery requests failed or hung |
| 3.4.9 | single | PASS | PASS | PASS |
| 3.4.10 (latest 3.x) | tx | PASS | FAIL: 9 hung, uncaught exception | FAIL: 27 hung, 14 of 150 failed |
| 3.4.10 | single | PASS | PASS | PASS |
| 4.0.0 | tx | PASS | PASS (20 bounded errors) | PASS (60 bounded errors) |
| 4.0.0 | single | PASS | PASS | PASS |
| 4.1.1 | tx and single | PASS | PASS | PASS |
| 4.2.0 | tx and single | PASS | PASS | PASS |

Uncaught exception on 3.x: `Cannot read properties of null (reading 'write')`. Tenant mismatch and tenant leak were zero in every case, including the failing ones. Raw output was captured per case; the harness is repeatable.

## 3. Conclusions
3.1 R13 reproduces on 3.4.9 and is not fixed by the latest 3.x release (3.4.10). The caret range `^3.4.4` therefore offers no fix inside major version 3.
3.2 Every 4.x release tested (4.0.0, 4.1.1, 4.2.0) is bounded and survives: no hang, no process-level event, full recovery, no tenant leak.
3.3 The single-statement lookup is safe on every version. The exposure is the transaction path, which is every `withTenant` call.
3.4 No process-level exception handler was added, as instructed.

## 4. Compatibility check of 4.2.0 against this repository (scratch copy only)
4.1 Type check clean; `nest build` clean; the built `database.module` loads the driver and a camel-case query returns correctly under Node 22.
4.2 Full API suite with the real-PostgreSQL matrix: 133 suites passed, 1,838 tests passed, 6 skipped. This equals the 3.4.9 baseline. No assertion was changed.
4.3 Finding: 4.x is ESM-only. Production is unaffected on Node 22.13 or later, because `require()` of an ES module is supported (the repository pins `node >= 22.13.0`; confirm the Render service runtime is not below that, which is not verified here because Render was not touched). Jest cannot load it with the repository configuration (two suites that import `postgres` directly failed to start). The scratch run passed after a test-only jest change: `transformIgnorePatterns` letting the driver be transformed, plus a `.js` ts-jest transform with `allowJs`. That change would be part of any upgrade and must be reviewed.
4.4 Not yet covered: a breaking-change read of the 4.0 release notes (network was not used for it); the web and mobile apps do not use the driver; `run-migrations.ts` imports it and was type-checked and built but the runner was not executed against 4.x on a real migration set.

## 5. Rollback implications of an upgrade
5.1 The change is one dependency (exact pin recommended, for example `postgres@4.2.0`) plus the lockfile and the jest config. Rolling back is a revert of those files and a redeploy; there is no schema, data or API change.
5.2 The driver is shared by every query, so a regression would be broad. Mitigation: staging soak under load with a forced database restart before any production release; keep the release separate from the Gate A to C security changes.
5.3 Not recommended: staying on 3.x with a process-level handler (rejected by you), or relying on the freshness lookup change alone (it does not protect the transaction path).

## 6. Recommendation and requested decision
6.1 Treat 4.2.0 (exact pin) as the candidate. Next local steps, if you approve: run the migration runner against 4.2.0 on the scratch databases from 001 to 105; read the 4.x release notes; repeat the harness with a real restart of the PostgreSQL service (not only backend termination); extend the harness to prepared statements, `sql.json` arrays and `reserve()`.
6.2 No repository dependency change is made until you approve the evidence and rollback plan.

## 7. Extended validation (owner-approved scope, local only)
7.1 Migration runner on fresh disposable databases (`m4os_scratch_run339`, `run420`, `dist420`; migrations 001 to 105 and 107 only, 106 removed from the scratch copy and never run). The real `run-migrations.ts` ran under 3.4.9 and under 4.2.0: 105 files applied each, `pg_dump -s` of the two databases identical except two random tokens PostgreSQL adds to dumps. A second run applies nothing. The compiled runner (`node dist/database/run-migrations.js`, the exact pre-deploy command) with the migration files copied as the Dockerfile does applied 105 files plus 107, then synced the `app_user` password through the session-local function. A deliberate failure file (`990_scratch_failure_probe.sql`, division by zero) stopped the runner with exit 1; the file's own transaction rolled back, the next file (`991`) was never applied, and nothing was recorded in `_migrations`. The probe files were removed.
7.2 Rollback-related coverage: `verify-migration-107.sh` (apply twice, backfill, defaults, RLS, constraint, rollback, re-apply) passes on a fresh database built from 001 to 105 (migration 106 never applied). Rollback of the driver itself is a dependency revert (section 5).
7.3 Service restart under in-flight API transactions. Script `apps/api/test/scripts/r13-restart-test.js` uses the real `DatabaseService.withTenant` from the built API with production pool options, 60 concurrent workers each running a transaction that holds for 20 ms and reads `companies` under a tenant context (a correct result is exactly the tenant's own row). At 3 s the local PostgreSQL service is restarted (`fast` and `immediate` modes, about 2.3 to 2.5 s outage).
| Driver | Runs | Result |
|---|---|---|
| 3.4.9 | 4 | 4 of 4 FAIL: uncaught exception `Cannot read properties of null (reading 'write')` every time; all 60 workers hung forever in 3 of 4 runs and never recovered; in the fourth, 18 of 1,035 later requests failed |
| 4.2.0 | 6 | 6 of 6 PASS: no hung request, no process-level event, at most 20 errors in total (the in-flight transactions at the restart, which is the pool size), first success about 55 ms after the service returned, 100% of requests after recovery succeeded (about 10,300 per run), slowest request 2.6 s (waiting for the service), no tenant mismatch in any result, 0 of 100 context-free reads saw a tenant value afterwards |
7.4 Behaviour comparison (`r13-driver-compat-probe.mjs`, 25 checks with the repository's `postgres.camel` transform): JSON round trips, Date to `timestamptz`, booleans, bigint, numbers, uuid arrays with `ANY`, text arrays, Buffer, null, undefined, dynamic `SET` and `IN` lists, count and numeric result types, column renaming, savepoints. 24 identical. One difference: a JavaScript `Date` written to a `timestamp WITHOUT time zone` column while the session time zone is not UTC is now taken as UTC (3.x applied the session zone). The schema built from migrations 001 to 107 has no `timestamp without time zone` column, and the production cluster time zone is not verified here (local default is UTC). The option `infer: true` restores 3.x typing if ever needed.
7.5 Official 4.x release notes (GitHub releases pages for v4.0.0 and v4.2.0; the pages fetched did not carry v4.1.0 or v4.1.1, so those two are covered only by the test evidence above). Breaking or behaviour changes relevant to this repository: ES-module only (`require` works on Node 20.19 and 22.12 or later via `.default`, which TypeScript interop already uses); Node 20 or later; `sql.array()` removed (the repository does not call it); parameter types now chosen by the server (see 7.4); infinity timestamps map to `Infinity`; `sql.begin` rejects if the server turns a COMMIT into a rollback; a query on a released reserved connection or finished transaction rejects; a query that cannot be serialised aborts its transaction; new options `queue_timeout` and `min` (could address R14, not used); `max` from a URL or `PGMAX` is a number and `false` in `PG*` variables now means off (the repository sets options in code). 4.2.0 adds fixes for connections lost or cancelled during transactions. No 3.x release after 3.4.9 exists.
7.6 Render Node runtime, from repository files only (the live Render service was not queried, to honour the no-production-access instruction). The API service `engineeringos-api` is `runtime: docker` from `apps/api/Dockerfile`, whose builder and runtime stages use `node:22-alpine`, a floating major tag; `package.json` declares `engines.node >= 22.13.0`; the pre-deploy command is `node apps/api/dist/database/run-migrations.js`. The compiled output loads the ES-module driver through `require` (verified on Node 22.23.5 locally). Node 22.12 and later satisfy the driver. The floating tag means a rebuild takes the newest 22.x, so the real runtime is whatever the last image build pulled. Verification still needed from you or on approval: print `node -v` in the deployed container (for example a one-off job or the health endpoint in a staging build). Recommendation for the upgrade release: pin the image to a minor version (for example `node:22.13-alpine` or newer) so the driver requirement cannot be lost silently.
7.7 Test infrastructure change required by an upgrade: Jest cannot load an ES-module dependency with the current configuration (two suites failed to start). The working fix, validated on the scratch copy (133 suites, 1,838 tests, same as baseline), is a jest transform entry for JavaScript with `allowJs` plus `transformIgnorePatterns` allowing the `postgres` package. It is test-only.

## 8. Rollback plan for the driver upgrade (for separate approval)
8.1 Change set: `apps/api/package.json` (exact pin `postgres` 4.2.0), `pnpm-lock.yaml`, jest config, optional Dockerfile Node pin. No SQL, schema or API change.
8.2 Order: deploy the driver upgrade as its own release, after Gate A and separate from migrations. Staging soak first: sustained load, a forced PostgreSQL restart (as in 7.3), a failover if the platform offers one, and the migration runner.
8.3 Rollback trigger: any rise in 5xx or `SESSION_CHECK_UNAVAILABLE`, pool errors, process restarts, or a data-shape difference in a response. Rollback: redeploy the previous release (Render keeps previous images), or revert the commit and redeploy. Because no schema changed, no data repair is involved.
8.4 Not rolled back by a driver revert: nothing. A driver revert reintroduces R13, so keep the staging evidence and consider reducing exposure (maintenance windows for database restarts) while on 3.x.
8.5 Remaining risks: ES-module loading depends on the Node runtime version (7.6); 4.1.x was not read in release notes; production time zone and any future `timestamp without time zone` column (7.4); one real engine only (PostgreSQL 16 locally; production version unverified).
8.6 Open decision for you: approve the upgrade as a separate release candidate with the staging soak, or hold it. Recommendation: approve it as the blocker fix, before any production traffic depends on Gate A.
