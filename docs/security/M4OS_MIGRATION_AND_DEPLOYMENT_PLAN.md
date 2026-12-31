# M4OS Migration 106 Review and Deployment Strategy

Status: PLAN ONLY. Nothing in this document has been executed against production, and migration 106 has not been executed anywhere, including local databases. Prepared 3 December 2026 on branch `security/remediation-phase-2`. Nothing is pushed.

## 1. What was and was not done

1.1 Migration 106 was reviewed by reading the SQL and every code path that touches its table. It was NOT run, in line with the instruction "no migration 106 execution". Where this document says a statement is safe, the basis is static review and the identical constructs that have been exercised in migration 107 and in the 105 existing migrations, not an execution of 106.

1.2 Three read-only SQL scripts for the owner were written and tested only against disposable local databases built from migrations 001 to 105 (`docs/security/prod-verification/`). No production connection was made and no production data was seen.

1.3 One unpublished local branch, `analysis/r1-without-107` (tip `7c53c6a`), was created to prove that a release containing 106 but not 107 is buildable. It is analysis evidence and must not be pushed or merged as it is.

## 2. Migration 106 review

2.1 Purpose. It creates `company_registration_invites`, the table behind invite-only company registration (finding F-04). The application code in `tenancy.service.ts` claims an invitation with one atomic `UPDATE ... RETURNING` inside the registration transaction, and the operator script `apps/api/scripts/create-company-invite.ts` inserts invitations.

2.2 Content. One new table (token hash, invited email, note, expiry, used timestamp, used company id with a foreign key to `companies` that sets null on delete), one expression index on `lower(invited_email)`, row-level security enabled and forced with a single policy that admits only a transaction that has set `app.system_bypass`. No existing table, column, row or policy is touched. It uses `IF NOT EXISTS` and `DROP POLICY IF EXISTS`, so a second run is harmless. It does not depend on 107 and 107 does not depend on it.

2.3 Findings.

| # | Finding | Severity | Assessment |
|---|---|---|---|
| 106-1 | No explicit `GRANT` to `app_user`. | Low | The table relies on the default privileges set by migration 052 (`ALTER DEFAULT PRIVILEGES ... TO app_user`). Migration 085 states the same reliance and has run in production. The grant only applies if the 106 migrator is the same role that ran 052. Verified after the fact by section B5 style check on the new table (see 5.4). |
| 106-2 | The file contains its own `BEGIN` and `COMMIT`. | Info | Same pattern as migrations 056 and 107. The runner sends each file as one multi-statement string, so a failure inside the file rolls the whole file back and leaves no `_migrations` row. |
| 106-3 | `gen_random_uuid()` is used as a column default. | Info | Built in from PostgreSQL 13, and already used by 056 and 107. Production server version must be confirmed (check 5.2). |
| 106-4 | With 106 applied and no invitation issued, nobody can register a company. | Business | This is the intended behaviour of the owner's decision. New customers need an operator-issued invitation. |
| 106-5 | The operator script connects with the migrator credential. | Process | Running it from a workstation means the owner credential leaves Render. The owner should decide where it runs (Render shell on the API service already holds the credential). |
| 106-6 | `used_company_id` is set to null if the company is later deleted. | Info | The audit link is lost on company deletion. Acceptable. |
| 106-7 | A bulk `TRUNCATE companies CASCADE` empties the table through the foreign key. | Info | Only relevant to destructive maintenance, not normal operation. |

2.4 Failure behaviour if the code runs without the table. Only `POST /company/register` queries it. That call fails with HTTP 500 (closed to the public). No other endpoint reads the table, so an absent table cannot affect login, projects, issues, chat or the Public API.

2.5 Order sensitivity. New code before the table: registration returns 500, everything else works. Table before new code: old code still has public registration, so the vulnerability remains until the new code is live. Neither order damages existing data.

## 3. Dependency and rollback analysis

3.1 Dependencies of 106: the `companies` table, `gen_random_uuid()`, the `app.system_bypass` convention from migration 057, and default privileges from 052. All exist from migration 057 onward.

3.2 Dependencies on 106: the invite-only registration code, the operator script, the web registration page that reads `?invite=`. Nothing in Phase 2 depends on it.

3.3 Rollback. The reference script is `docs/security/rollback/106_down.sql` (not authorised to run). It drops the table and the `_migrations` row. The data lost is the invitations only. The material risk is not the SQL but the consequence: rolling the application back to the code that is in production today re-opens public company registration. Rolling forward (leaving the inert table in place) is the recommended response to any problem.

3.4 Rollback of 107 is documented separately in `docs/security/rollback/107_down.sql` and `107_revoke_scoped_keys.sql`. Scoped keys must be revoked before the application is rolled back, because old code reads a scoped key as company-wide.

## 4. How the deploy actually applies migrations

4.1 Facts from `apps/api/src/database/run-migrations.ts` and `render.yaml`.

4.1.1 Render runs `node apps/api/dist/database/run-migrations.js` as the API service's pre-deploy command, on every deploy.

4.1.2 The runner lists every `.sql` file in the image, sorts by name, and runs each one not yet recorded in `_migrations`. There is no allow-list, no ceiling, no dry run and no per-file confirmation.

4.1.3 It stops at the first failure and exits non-zero, which aborts the deploy. Files applied before the failure stay applied.

4.1.4 Each deploy also runs the one-time object-storage purge task (skipped once recorded) and re-sets the `app_user` password from `DB_PASSWORD`. Both pre-date this work.

4.2 Consequence. Merging `security/remediation-phase-2` into `main` as it stands would apply 106 and 107 together in a single deploy, with no opportunity to approve them separately. Any later deploy of any commit that contains either file does the same. This is the accidental-execution route to close.

## 5. Read-only production schema comparison plan

Run by the owner. I do not need, and will not accept, any credential. Output files contain catalog metadata only.

5.1 Preconditions: a recent backup and a known restore point exist before any later approval; confirm in the Render database dashboard. This is a prerequisite for Gate A, not for these read-only checks.

5.2 Script `03_migration_state.sql`. Reports the newest applied migrations, any of files 001 to 105 missing from `_migrations`, any unknown entries, whether 106 or 107 is recorded, and whether their objects already exist. Expected before approval: nothing missing, nothing unknown, 106 and 107 absent, all three objects absent. Also run `SHOW server_version;` and report it.

5.3 Script `02_schema_fingerprint.sql`. Prints, per catalog section, a row count and an md5 over normalised content (columns, constraints, indexes, policies, row-security flags, grants, functions, triggers), followed by the content. I build the same fingerprint locally from migrations 001 to 105 and compare section by section. A matching md5 proves that section is identical; a mismatch is diffed line by line. Known legitimate differences are listed in 5.5.

5.4 After any future approved migration, the same script is run again and compared with the locally built schema for that migration level. For 106 the new table is also checked with `SELECT has_table_privilege('app_user','company_registration_invites','INSERT')` and the policy listing from section B4.

5.5 Local baseline results (disposable database, migrations 001 to 105 applied as a superuser, synthetic only). Expected local-versus-production differences: owner role names, grants whose grantor differs, and the role `app_bypass_rls`, which migration 057 records may never have been created on the managed database. Local fingerprint summary:

| Section | Count |
|---|---|
| columns | 1,393 |
| constraints | 586 |
| indexes | 328 |
| policies | 193 |
| row-security flags | 103 |
| grants | 206 |
| functions | 80 |
| triggers | 3 |

## 6. Independent verification of the production runtime role and RLS

6.1 Why it matters. Row-level security protects tenants only if the API connects as a role that is neither a superuser nor the table owner and does not carry BYPASSRLS. The repository is designed for this (`DB_USER=app_user` for the runtime, a separate `DB_MIGRATOR_*` credential for migrations) but production state cannot be proven from the repository. The item stays OPEN until the owner supplies the evidence below.

6.2 Four independent pieces of evidence, each answering a different failure.

6.2.1 Catalog evidence, script `01_runtime_role_and_rls.sql`, run with the runtime credential: the role is not superuser and not BYPASSRLS (A1), belongs to no role that is (A2, A3), owns no table (A4, A5), every RLS table is forced (B1), the audit log cannot be updated or deleted (B5).

6.2.2 Black-box evidence, same script, section D: counting `companies` with no tenant context and with a non-existent tenant must return 0. A non-zero count proves RLS is not applied to that connection, whatever the catalog says.

6.2.3 Live connection evidence, run with the migrator credential: `SELECT usename, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1;` while the API is serving traffic. Expected: the API connections appear as `app_user`, not as the owner.

6.2.4 Configuration evidence, by the owner in the Render dashboard: the API service's `DB_USER` is `app_user`, `DB_MIGRATOR_*` is present only for the pre-deploy command, and no other service connects with the owner credential.

6.3 Findings from running the script on the local baseline (migrations 001 to 105). These are expected to be reproduced or refuted by production.

6.3.1 Eighteen `tenant_isolation` policies lack the empty-setting guard that migration 052 introduced (for example `webhook_endpoints`, `webhook_deliveries`, `email_messages`, `zone_progress`, `user_ai_connections`). Behaviour: a query on such a table with no tenant context errors (`invalid input syntax for type uuid`) instead of returning no rows. This fails closed, so it is an availability defect, not a leak. Migration 107 fixes the same defect for `api_keys` only.

6.3.2 Three tables (`document_external_shares`, `notification_email_deliveries`, `notification_whatsapp_deliveries`) have RLS enabled but not forced. This matters only if the runtime ever connects as the table owner.

6.3.3 Locally, `app_user` is a member of `app_bypass_rls`, a BYPASSRLS role, with the right to `SET ROLE` to it. Migration 057 says that role could not be created on the managed database. If it exists in production with that membership, anyone able to run arbitrary SQL as `app_user` could bypass RLS. Script sections A2 and A3 settle this.

6.3.4 A follow-up migration (not 106 or 107) would guard the 18 policies, force the three tables and revoke the `app_bypass_rls` membership. It is listed as a future work item and is not drafted until the owner has seen the production output. Update, 31 December 2026: the policy guards are done, in migrations 144 (CAD tables) and 145 (all others), at the owner's request; the other two items remain open.

## 7. Deployment strategy that separates the approvals

7.1 Principle. Each migration is approved separately, by name, and travels in its own release. A release branch never contains a migration file that has not been approved for that release.

7.2 Release composition (verified locally).

| Release | Contents | Migrations in the image | Gate |
|---|---|---|---|
| R1 | Phase 1 and 1B, W1 to W5, fixes `0946d29` (users update) and `4cb35aa` (Redis fail-fast), audit endpoint policy, `SESSION_FRESHNESS_DB_CHECK=all` | 106 only | Gate A |
| R2 | W6 API-key project scopes, client changes, fix `8ec7218` (the `api_keys` policy, which is part of 107), the verification matrix | 107 only (added) | Gate B |
| R3 | API-key lifecycle (plan in a separate document) | 108 (added) | Gate C |

7.3 Evidence that R1 is buildable without 107. Commits `7afbd8b` (W5) plus `0946d29`, `4cb35aa`, `99fa601` and `faca2f8`, assembled on the local branch `analysis/r1-without-107` (tip `7c53c6a`): TypeScript compiles; the API suite passes in full (131 suites, 1,568 tests). The matrix specs and the 107 files are absent from that image. The assembly needed hand-resolution of the environment-variable files, so the final R1 branch must be rebuilt cleanly and re-verified when the owner approves Gate A.

7.4 Controls against accidental execution of 106 (or 107), in order of preference. None is implemented; each needs separate approval.

7.4.1 Never merge `security/remediation-phase-2` itself. Merge only the release branches in 7.2, each after its own approval. Zero code change, zero configuration change. This is the baseline control.

7.4.2 Ask the owner to enable GitHub branch protection on `main` (required review, no direct pushes). I may not change GitHub settings.

7.4.3 Switch the Render service from automatic to manual deploys for the duration of the rollout, so that a merge cannot deploy by itself. This is a Render configuration change and needs approval.

7.4.4 Add a ceiling to the runner (for example `MIGRATIONS_CEILING=105` read from the environment, files above it listed and skipped, unset meaning today's behaviour) plus a `--list` mode printing pending files. This is a code change to the deploy path and is deliberately not made. It adds a second lock but must itself be reviewed, and it depends on an environment variable being present, so it does not replace 7.4.1.

7.5 Stages.

7.5.1 Stage 0, no production change: the owner runs scripts 01, 02 and 03 and returns the output; I compare it with the local baseline and report. Backup and restore point confirmed.

7.5.2 Gate A: owner approves R1 and the single execution of 106. Before merge: rebuild R1 cleanly, run the full suite and the local checks again, and print `ls migrations | tail -3` from the built image to prove 107 is absent. After deploy: rerun 03 and 02; confirm 106 is recorded, 107 is not, the new table has RLS forced and `app_user` has DML on it. Keep `PROJECT_ACCESS_MODE=log`.

7.5.3 Observation window: at least seven working days in log mode. Review the would-be denials, the `SESSION_CHECK_UNAVAILABLE` rate, request latency and the database connection count. Decision to enforce is a separate approval and an environment-variable change only.

7.5.4 Before Gate B: a read-only inventory of existing API keys (count, creation date, last used), which tells us how many legacy integrations exist. Gate B approves R2 and the single execution of 107. `API_KEY_PROJECT_SCOPE_MODE` stays `log`.

7.5.5 Gate C and later, per the API-key plan. Enforcement flips (`PROJECT_ACCESS_MODE=enforce`, `API_KEY_PROJECT_SCOPE_MODE=enforce`) are separate approvals, each after its own observation period.

7.6 Rollback per stage. R1: redeploy the previous image is possible but re-opens public registration (3.3); prefer a forward fix. R2: revoke scoped keys first, then redeploy. A rollback never needs to touch the database unless the owner decides so.

## 8. What I will not do without approval

Push, merge, open a pull request, deploy, change the pre-deploy command or any Render setting or GitHub setting, run 106 anywhere, run 107 anywhere except a disposable local database, connect to production, or handle any production credential or data.
