# M4OS Quality Gate

How a change to M4OS is tested and released. For commands and debugging, see [TESTING_RUNBOOK.md](TESTING_RUNBOOK.md).

## 1. The rule

A change is complete when its checks have passed, not when its code is written. The product owner approves every merge and every deployment. Nobody else, and no automation, does either.

## 2. The gate

`.github/workflows/ci.yml` runs on every pull request and every push to `main`. Its last job, **Quality Gate**, passes only if every job below succeeded. A failed, skipped or cancelled job fails the gate.

| Job | What it proves | Level |
|---|---|---|
| Typecheck, build, lint | Every package compiles, builds and passes lint | Static |
| Unit tests | API, IFC service, mobile and extension logic; API and IFC coverage floors | 1 |
| Web tests | React components and page logic; web coverage floor | 1 |
| Database integration tests | Real SQL and row-level security as `app_user` on PostgreSQL 16. Fails if a database suite was skipped | 2 |
| Full system tests | The built API and IFC worker with real PostgreSQL and Redis, used over HTTP with real sign-ins | 2 |
| Browser tests | The built web app in Chromium against the same real system: every page, and the main workflows as a person does them | 3 |
| AI service tests | Python type check, FastAPI routes, OCR; coverage floor | 1 and 2 |
| Dependency audits (Node in the lint job, Python in its own) | No new known vulnerability in the packages that run in production | Security |

Three points about how it runs:

1. A newer push cancels the older run on a pull request. Runs on `main` are never cancelled, so every commit there has its own result.
2. There are no path filters in this workflow. A required check that does not start stays pending and blocks the pull request, and the parts of M4OS are too connected to skip safely.
3. Code scanning (`codeql.yml`) runs beside the gate. Its findings are in the repository's Security tab.

Other workflows (Android, Windows agents, GIS preparation, converter builds, Lighthouse) run only when their own files change and are not part of the gate.

### Status

| Phase | Content | Status |
|---|---|---|
| 1 | Audit | Done |
| 2 | Gate, coverage floors, full system tests, documentation | Done |
| 3 | Critical workflows: access control, Documents Hub, IFC lifecycle, NEXUS, tasks and issues | Done |
| 4 | Browser tests with Playwright | Done |
| 5 | Blocking dependency audits, code scanning, pinned actions in every workflow | Done |
| 6 | Quality Gate required on `main` | Done |

What was built, with the results: [IMPLEMENTATION_REPORT.md](IMPLEMENTATION_REPORT.md).

### Protection of `main`

GitHub enforces these for everyone, administrators included:

1. A change reaches `main` only through a pull request whose **Quality Gate** has passed.
2. The pull request must contain the latest `main`. Two changes that each pass alone can still break each other, so after one merge the other open pull requests are updated and tested again.
3. No force-push to `main`, and it cannot be deleted.

Render deploys each commit on `main` at once. It does not wait for the checks there, because the same code has just passed them in the pull request. Do not set Render to "After CI Checks Pass": the post-deploy health check is itself a check on that commit and waits for the deployment, so neither would start.

If a job in the gate is renamed, keep the name `Quality Gate` for the last one. GitHub looks for that name.

## 3. Release rules

| Check | Requirement |
|---|---|
| Build, TypeScript, lint | Must pass |
| Unit, integration and full system tests | Must pass |
| Browser tests | Must pass |
| Coverage | Not below the package's floor |
| Security | No new unresolved critical or high finding |
| Regression test | Required with every defect fix |
| Merge and deployment | Product owner's approval |

Never do any of these to get a pass: delete, skip or weaken a test; lower a coverage floor; add `|| true`; re-run a failure until it goes away without finding the cause.

## 4. Coverage

Floors are in `.github/coverage-floors.json`: line coverage per package, set just below what was measured when the gate was introduced.

1. A floor only goes up. Raise it when coverage has clearly improved.
2. There is no 100% target. Cover the behaviour that matters: permissions, state changes, data loss, error handling.
3. The API figure counts unit tests only. Database and full system tests come on top of it.

## 5. Dependencies

The audits block a high or critical finding in the Node packages of the API, IFC worker and web app, and any finding in the Python services. The mobile app is left out: it is not deployed from here.

A new finding can appear without any change of ours, because it was published that day. Then:

1. Update the package. For one that comes with another package, raise its line under `overrides` in `pnpm-workspace.yaml`, within the same major version.
2. If only a major version fixes it, plan that upgrade with its own tests. Until then, add the finding to `.github/accepted-advisories.json` in a pull request that says why M4OS can wait. The product owner approves it. A Python entry names a package version, so it also covers what is found in that version later.
3. Remove the entry when the upgrade is done.

Every action in a workflow is pinned to a commit, and every workflow states its permissions. CI checks both.

## 6. Choosing the test

Use the lowest level that can really catch the fault.

| What changed | Test | Where |
|---|---|---|
| A rule or calculation | Unit | `*.spec.ts` or `*.test.tsx` beside the code |
| SQL, migrations, tenant isolation | Database | `*.db.spec.ts` or `*.pg.spec.ts` beside the code |
| Permissions on a route, sign-in, queues, storage, API and worker together | Full system | `apps/api/test/stack/*.stack.ts` |
| A workflow across several screens, uploads from the browser, the 3D viewer | Browser | `apps/web/e2e/*.e2e.ts` |
| Python service | pytest | `apps/ai-service/tests/` |

A permission rule always needs a test with real guards and a real database. A mocked permission check proves nothing about access.

## 7. Fixing a defect

1. Reproduce it.
2. Write a test that fails because of it. Run it and see it fail for that reason.
3. Fix the code.
4. Run the new test, then the package's other tests.
5. Name the test after the behaviour that must hold ("refuses an expired token"), and give the cause in the pull request.

If a test cannot be written, say so in the pull request, with the reason.

## 8. Workflow for every task

1. **Understand.** Read the request, the affected modules and their tests. Note what could regress.
2. **Plan.** Set the scope, the acceptance criteria and the tests needed.
3. **Implement.** Make the smallest change that does the job, in the existing style.
4. **Test.** Run the affected suites locally, then the gate through a pull request.
5. **Fix.** Find the real cause of any failure. After a reasonable number of attempts, stop and report it.
6. **Report.** What changed, tests run, passed, failed and skipped (with reasons), coverage change, remaining risks, pull request link.
7. **Wait.** Merge and deploy only on the product owner's word.

## 9. Test data

1. Synthetic companies, people and files only. Addresses end in `.test`.
2. No production credentials in tests or CI. The CI workflow uses no repository secrets.
3. Test databases must be on localhost. The full system tests create and drop only their own database, `m4os_stack_test`.
4. Never commit a customer's IFC, drawing or document as a fixture.
