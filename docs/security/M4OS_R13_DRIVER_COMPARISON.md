# R13: postgres.js connection-kill failure, driver comparison (local evidence, 3 December 2026)

Status: evidence for owner review. No dependency in the repository has been changed. Driver versions were installed only in an isolated directory outside the repository (npm aliases). No production credential or data was used.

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
