# M4OS Testing Runbook

How to run, debug and read the tests. For the rules, see [QUALITY_GATE.md](QUALITY_GATE.md).

## 1. Setup

You need Node 22.13 or later and pnpm 11.15.1. Database and full system tests also need PostgreSQL 16 and the `redis-server` command. AI service tests need Python 3.12 and `tesseract`.

```bash
pnpm install --frozen-lockfile
```

## 2. Quick reference

| Purpose | Command |
|---|---|
| Typecheck, lint | `pnpm typecheck`, `pnpm lint` |
| Every JavaScript test without a database | `pnpm test` |
| One API file | `pnpm --filter api test documents.service` |
| One web file | `pnpm --filter web test src/pages/bim/BimModelsPage.test.tsx` |
| One test by name | add `-t "part of the name"` |
| Coverage | `pnpm --filter api test:cov` (also `web`, `ifc-service`); open `coverage/lcov-report/index.html` in that package |

## 3. Database tests

They skip themselves unless their variables point at a local database whose name contains `test` or `scratch`. **They delete data: use a throwaway database.**

```bash
docker run -d --name m4os-test-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=rc_test -p 55432:5432 postgres:16-alpine

export DB_HOST=localhost DB_PORT=55432 DB_NAME=rc_test DB_USER=postgres DB_PASSWORD=postgres
pnpm --filter api db:migrate

ADMIN=postgres://postgres:postgres@localhost:55432/rc_test
APP=postgres://app_user:postgres@localhost:55432/rc_test
export DRAWING_DB_TEST_URL=$ADMIN
for s in REQ MAIL INVITE AUTHZ SUB NEXUS AMNEX; do export ${s}_PG_URL=$APP ${s}_PG_ADMIN_URL=$ADMIN; done

pnpm --filter api exec jest --runInBand --testPathPattern '\.(db|pg)\.spec\.ts$'
pnpm --filter ifc-service exec jest --runInBand --testPathPattern '\.db\.spec\.ts$'
```

Keep `--runInBand`: these suites share tables. The list of variables in the `db-integration` job of `ci.yml` is the authority. A new suite with a new variable must be added there, or the job fails.

## 4. Full system tests

`apps/api/test/stack/stack.mjs` creates a database, applies the migrations, adds synthetic data and starts storage, Redis, the API and the IFC worker on free ports. It removes everything afterwards.

```bash
pnpm --filter api build && pnpm --filter ifc-service build
export STACK_PG_ADMIN_URL=postgres://postgres:postgres@localhost:55432/postgres
pnpm --filter api test:stack
```

1. **They test the build.** Rebuild after changing API or worker code, or you are testing the old version.
2. **Logs:** a startup failure prints the end of the failing process's log. `STACK_KEEP_LOGS=1` keeps all logs and prints their folder. CI attaches them as `stack-logs` when the job fails.
3. **Explore by hand:** `node apps/api/test/stack/stack.mjs` starts the same system and prints its address and test password.
4. **Isolation:** the processes do not receive your shell's variables. The storage stand-in keeps files in memory.
5. **Not included:** the AI service. AI features report it as unavailable here.

To add a test, create `apps/api/test/stack/<topic>.stack.ts`:

```ts
import { PROJECT_A, signIn } from './client';

it('lets a member read the project', async () => {
  const { call, token } = await signIn('member@a.test');
  expect((await call('GET', `/projects/${PROJECT_A}/documents`, { token })).status).toBe(200);
});
```

| Suite | Covers |
|---|---|
| `auth`, `roles`, `project-access` | Sign-in, tokens, what each role may do, access changes during an open session |
| `routes` | Every documented API route: needs a sign-in, refuses non-members, shows no records of another project or company, answers a bad id without a server error |
| `documents-hub`, `ifc-import`, `nexus`, `issues-tasks`, `amnex` | One workflow each, from start to end |

`seed.sql` lists the people and projects. Pick the person whose role fits the case rather than adding one.

**When `routes` fails on a route you added:** a route open without a sign-in must be put on its `PUBLIC` list, with the reason in the pull request. For every other failure, fix the route, not the test.

Each `signIn()` and `client()` acts as a separate computer, so tests do not use up each other's sign-in allowance. The limits themselves stay on.

## 5. Browser tests

Playwright opens the built web app in Chromium. Behind it runs the same real system as in section 4. The pages are served with the redirects and headers from `render.yaml`, so a page missing there fails here as well.

```bash
pnpm --filter api build && pnpm --filter ifc-service build && pnpm --filter web build:e2e
pnpm --filter web exec playwright install chromium   # first time only
export STACK_PG_ADMIN_URL=postgres://postgres:postgres@localhost:55432/postgres
pnpm --filter web test:e2e                 # everything, about 3 minutes
pnpm --filter web test:e2e issues --project=desktop   # one file
```

| File | Covers |
|---|---|
| `pages` | Every page in `App.tsx` as administrator and as client on a desktop, and as administrator on a phone: it opens, is not empty and does not scroll sideways. A new route is included by itself |
| `auth` | Sign-in and sign-out, reload, two tabs, the welcome tour, someone outside the project |
| `issues`, `drawings`, `bim`, `nexus` | One workflow each, through the screens |

1. **They test the build.** Rebuild after a change.
2. **Every test also fails on** a script error, a failed request or a 5xx answer. The exceptions are listed in `app.ts`, with the reason.
3. **Do not run them together with the full system tests.** Both use the database `m4os_stack_test`.
4. **To see a failure:** open the screenshot in `apps/web/test-results`, or add `--headed` or `--trace on`. CI attaches `browser-report`.
5. **To write one:** start with `openAs(page, 'member@a.test', '/projects')` from `app.ts`, and find things by their label or role, as a person does. Give records a name of their own, because the tests run at the same time on one database.

## 6. AI service tests

```bash
cd apps/ai-service
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python -m mypy && python -m pytest -q --cov=app
```

The embedding tests skip when their model cannot be downloaded.

## 7. Reading a CI result

1. Open the pull request's **Quality Gate** check. It lists every job and its result.
2. Open the job that failed. The run's **Summary** page shows test counts and coverage for each package.
3. Reports are attached to the run for 14 days: `coverage-api-ifc`, `coverage-web`, `coverage-ai`.

| Message | Meaning | Action |
|---|---|---|
| `below its floor` | New code has too few tests | Add tests. Do not lower the floor |
| `GHSA-…` or `package==version` with an error | A known vulnerability that is not accepted | See "Dependencies" in QUALITY_GATE.md |
| `Not run or failed` (database job) | A database suite was skipped or failed | Check its variable is set in `ci.yml` |
| `did not become ready` (full system or browser job) | The API or worker did not start | Read the log printed below the message |
| `dist is missing` | The apps are not built | Run the build commands in section 4 or 5 |
| 429 from the API | A rate limit | Use a new `client()` for each simulated person |

### Expected skips

A skip is not a pass. These are the known ones; anything else needs an explanation.

| Skipped | Reason | Covered by |
|---|---|---|
| Database suites in the unit job | No database there | Database integration job, which fails if one is skipped |
| `freshness-lookup.bench` | Benchmark, run by hand | Not covered in CI |
| `ifc-patcher.large`, `tools/bim-debug` | Need a large or customer IFC file | Not covered in CI |
| Real Paperbat program (AI service) | Program not installed there | Peditor workflow, when its files change |

## 8. A test that fails only sometimes

Treat it as a defect. Run the file alone, then with `--runInBand`. If only the full run fails, the usual causes are shared data, timing or a fixed port. Fix the cause: do not add a retry or a longer wait without knowing why.
