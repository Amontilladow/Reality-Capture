# M4OS Production Release: Execution Log and Deployment Sequence (3 December 2026)

Branch `release/m4os-2026-12-03`, 28 commits on top of production commit `5692d95c077d3f60b7208410a50af2995bfa597f`. Nothing has been pushed, merged or deployed.

## 1. Production baseline (verified from Render, read-only)
1.1 API `engineeringos-api` and web `engineeringos-web`: both live at 5692d95c077d3f60b7208410a50af2995bfa597f. Local `main` was behind (76602ba); the release branch was rebased onto production. Divergence: two web-only merges, no migrations, no dependency changes.
1.2 Node runtime: the build used base image digest sha256:1314fb30...88481a, equal to the Docker Hub `node:22-alpine` tag (Node 22.23.x). The postgres 4.x requirement (require() of ES modules, Node 22.12+) is met. The tag floats; pinning the digest is recommended as a later change.
1.3 Migration state: the last pre-deploy log shows all 105 files applied; 106 and 107 absent. Direct confirmation is BLOCKED: the production database IP allowlist is empty, so no external query (including scripts 01 and 02) can run. I did not change it.

## 2. Release contents
2.1 Security remediation and session-freshness changes (mode `all`, fail closed with 503 SESSION_CHECK_UNAVAILABLE), all-projects role guard for audit endpoints, participant-only direct messages, Redis-failure alert tag `SECURITY_ALERT[redis-session-invalidation-failed]`, API-key project scopes.
2.2 postgres.js 4.2.0, exact pin, in its own commit (revertable alone).
2.3 Migration 107 only (api_key_project_scopes). Default API_KEY_PROJECT_SCOPE_MODE=log: existing keys keep working.
2.4 NOT in the release: migration 106 (file moved to docs/security/held-migrations), API-key lifecycle, migration 108.

## 3. Controls added for the release
3.1 Runner ceiling (`migration-selection.ts`): the pre-deploy runner executes only files numbered up to 107 and never 106; anything else is logged `HELD` and not run. A repository guard test fails if a file above 107 or any 106 exists in the migrations directory. Raising the ceiling is a reviewed code change.
3.2 Registration fails closed: without the 106 table, company self-registration answers 403 REGISTRATION_CLOSED instead of 500. Business impact: new-company sign-up stays closed until 106 and the invite process are separately released. This matches the invite-only policy; the invite-creation script cannot work until then.
3.3 The runner prints the Node version and the ceiling at the start of every deploy.

## 4. Test evidence (local, scratch databases only)
4.1 API: 134 suites passed, 1,847 tests passed, 6 skipped, including the real-PostgreSQL authorisation matrix. tsc, ESLint and `nest build` clean.
4.2 Web: 39 files, 223 tests passed, tsc clean. Agent: 31 passed. 
4.3 Built runner on a fresh database: 107 applied; with probe files 106 and 108 present, both HELD and not executed.
4.4 Migration 107 forward, rollback and re-apply: all checks passed. Manifest check: applied (105) and pending (1: 107) equal the repository against origin/main.
4.5 Driver restart test on the final build, real PostgreSQL service restart under concurrent load: both modes PASS (0 hung, 0 tenant mismatch or leak, no process-level exceptions, recovery 100%).

## 5. Deployment sequence (requires owner authorisation)
5.1 Before merging: confirm in the Render dashboard that the API service has no environment override of SESSION_FRESHNESS_DB_CHECK, PROJECT_ACCESS_MODE or API_KEY_PROJECT_SCOPE_MODE that differs from the render.yaml values (log, log, all). The code defaults match.
5.2 Push the branch, open the PR, review CI.
5.3 Merge to main. Render auto-deploys the API (pre-deploy runs the migration runner: expected log shows 107 RUN and nothing else) and the web site. The API deploy comes first by its pre-deploy gate; the web is a static site and is compatible with both API versions.
5.4 If the pre-deploy step fails, Render keeps the previous API version live; nothing is switched. Stop and diagnose.

## 6. Post-deploy verification
6.1 Health `/api/v1/health` 200; pre-deploy log shows `node v22.x`, ceiling 107, 107 applied.
6.2 Authenticated checks (need test accounts supplied by the owner): login, project access allowed and denied, a second-tenant user cannot read the first tenant, deactivated user rejected immediately, audit endpoint refused for a project-scoped role, a pre-107 API key still works (mode log).
6.3 Monitoring for the first hours: 5xx rate, `SESSION_CHECK_UNAVAILABLE`, database pool errors, the alert tag above, and any API-key scope log lines.

## 7. Rollback triggers and procedure
7.1 Triggers: sustained 5xx above baseline, SESSION_CHECK_UNAVAILABLE persisting, authentication failures, pool errors or hangs, any tenant-isolation breach.
7.2 Application: redeploy the previous Render image (5692d95). Before rolling the application back past the API-key scope change, run docs/security/rollback/107_revoke_scoped_keys.sql so scoped keys are revoked rather than silently widened; then 107_down.sql only if the schema must also be removed.
7.3 Driver only: revert the driver commit (restores 3.4.9 and the lockfile) without touching the rest.
7.4 No data is deleted by this release.

## 8. Blocked
8.1 Scripts 01 and 02 against production (empty database allowlist). 8.2 Authenticated post-deploy checks (need test accounts). 8.3 Redis alert destination (platform, channel, owner, deputy not confirmed; no integration created).
