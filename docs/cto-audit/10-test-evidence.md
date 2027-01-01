# Test evidence

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

Run locally on 2027-01-01 on the branch, after merging `main`.

| Check | Result |
|---|---|
| API unit | 353 suites passed (44 skipped), 3,549 tests passed |
| API database suites | 43 suites passed (1 skipped), 669 passed, 6 skipped |
| Stack suites | 9 suites, 67 tests passed |
| IFC service tests (`jest ifc`) | 9 suites, 66 passed, 7 skipped |
| Web unit (baseline, before changes) | 367 files, 2,222 tests passed |
| Lint (API), typecheck | pass |

CI on pull request 521: all checks passed, including Quality Gate and CodeQL.
After deploy: API readiness ok, web 200, sign-in with an unknown address refused (401), no error logs.

Capacity and load harnesses: `apps/api/test/capacity`.
