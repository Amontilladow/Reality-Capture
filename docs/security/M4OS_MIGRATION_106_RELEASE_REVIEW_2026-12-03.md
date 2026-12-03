# M4OS Migration 106 Release Review (3 December 2026)

Status: REVIEW ONLY. Nothing pushed, merged, deployed or run against production. All evidence is from disposable local PostgreSQL databases and the repository. Prepared on local branch `release/m4os-106-prep` (commit f23172b, on top of production commit 9a55688). Recommendation: GO, subject to the conditions in section 7.

## 1. Security assessment
1.1 Strictly invite-only. The only company-creating code path is `TenancyService.register` (one `INSERT INTO companies` in the whole API). It claims an invitation first; no valid invitation gives 403 `REGISTRATION_CLOSED` with one generic message for unknown, used, expired and wrong-email tokens (no probing). The endpoint is throttled to 10 per minute. Real-PostgreSQL proof: unknown, malformed and empty tokens refused.
1.2 No reuse: one atomic UPDATE (`used_at IS NULL`) inside the registration transaction. Proven: second use refused; two concurrent registrations on one invitation gave exactly one success.
1.3 Expiry and revocation: `expires_at > NOW()` is enforced. There is no separate "revoked" column. Revocation is an operator action, `UPDATE ... SET expires_at = NOW()` on the invitation; proven to refuse registration and create no company. Gap: this is a manual database step (section 6, risk R3).
1.4 Failure safety: a failure after the claim (slug already taken) rolls the claim back, so the invitation is not burned. Proven.
1.5 First user: becomes `super_admin` on the active enterprise plan. Proven.
1.6 Isolation: Company A and B created through invitations; under the runtime role (`app_user`) each tenant session sees only its own users, cannot read the other company, its subscription, or update the other company's user (0 rows). The invitation table itself has RLS enabled and forced with only a system-bypass policy: tenant sessions read 0 rows and cannot insert. Proven.
1.7 Migration 107 and its controls: untouched by 106. 107 forward, rollback and re-apply verification passed again; the full API suite passes (134 suites, 1,847 tests passed, 14 skipped, including the real-PostgreSQL authorisation matrix). Scope mode stays `log`.
1.8 Migration 108 and other held migrations: the runner ceiling stays 107; a probe 108 file was HELD and not executed in the same run that applied 106. The hold list for 106 is emptied only because 106 is the subject of this approval. A repository guard test fails if any file above 107 is added, so no migration can ride along unnoticed.
1.9 Fail-closed if the table is absent: registration returns 403 (verified after running the 106 rollback script locally), not 500.

## 2. Migration and rollback assessment
2.1 Objects created: table `company_registration_invites` (token hash unique, invited email, note, expiry, used time, used company id with foreign key to companies, ON DELETE SET NULL), index on lower(invited_email), RLS enabled and forced, one policy. Additive only; no existing table, row or policy is touched. Idempotent (IF NOT EXISTS, DROP POLICY IF EXISTS). Runs in its own transaction.
2.2 Ordering: 107 is already applied in production; the runner applies a missing lower-numbered file by name. Verified locally from a production-shaped state (001-105 plus 107, then 106): only 106 ran.
2.3 Privilege: the table relies on default privileges for `app_user` from migration 052. Locally `app_user` has SELECT and INSERT and registration works. Production is unverified (risk R2); the same mechanism served migration 107's new table. Post-deploy check supplied.
2.4 Rollback: forward-fix preferred; the table is inert when unused. `docs/security/rollback/106_down.sql` drops the table and its `_migrations` row (tested locally; 107 untouched). Consequences: all invitations lost; registration stays closed (403). Rolling the application back to the pre-Phase-1 image would reopen public registration; the current production image (9a55688) is safe to return to.

## 3. Exact production release sequence (after your approval)
3.1 Preconditions: written approval naming migration 106; backup or restore point confirmed in the Render database dashboard; Render environment unchanged (no override of the three variables); CI green on the PR.
3.2 Files in the PR (7): `apps/api/src/database/migrations/106_company_registration_invites.sql` (moved back), `migration-selection.ts` and its spec (hold list emptied, guard updated), `registration-invites.pg.spec.ts` (new, skipped without a scratch database), `docs/security/prod-verification/03_migration_state.sql` (manifests), `docs/security/rollback/106_down.sql` (comment), the verification checklist document. No application runtime code changes.
3.3 Merge (merge commit) to main. Render redeploys all four services (API, web, AI service, IFC service), as before. The API pre-deploy runs the runner: expected log is `node v22.x; approved migration ceiling 107`, `RUN 106_company_registration_invites.sql`, `OK`, `1 migration(s) applied successfully`, and no other RUN line. Any other RUN line, or a failure, is a stop and the previous deployment stays live.
3.4 Post-deploy (about 15 minutes): health ok; logs show no new errors; an unknown-token registration returns 403 `REGISTRATION_CLOSED` (a request that creates nothing); the operator runs, read-only, `SELECT has_table_privilege('app_user','company_registration_invites','INSERT')` and the same for UPDATE and SELECT, plus `relrowsecurity` and `relforcerowsecurity` on the table; all must be true.
3.5 Impact on existing users and registration: none for existing logins, projects or keys. Registration changes from "closed because the table is missing" to "closed unless an operator-issued invitation exists".

## 4. Test-company creation procedure (authorised M4 IT/DevOps operator)
Do not insert companies or users directly. Only after 3.4 passes.
4.1 Run from a controlled host that can reach the production database, using a repository checkout at the release commit and the migrator credential supplied through the host's secret store, never typed into tickets or chat. Command: `pnpm --filter api exec ts-node scripts/create-company-invite.ts <email> 7 "synthetic verification"`.
4.2 Create exactly two invitations, validity 7 days: Company A for a disposable mailbox A-SUPER, Company B for a disposable mailbox B-ADMIN. The script prints each token once; hand it to the tester through the approved secret channel; do not store it in a ticket, chat or log.
4.3 Testers register at `/register-company?invite=<token>` with exactly that email, company names clearly synthetic (for example "ZZ M4OS Verification A" and "ZZ M4OS Verification B"), slugs `zz-verify-a` and `zz-verify-b`. The registering users are `super_admin` in their own company.
4.4 Disposable mailboxes: eight addresses on a domain M4 controls, one per account, none an employee's: A-SUPER, A-ADMIN, A-ENGMGR, A-PM, A-SITE, A-VICTIM, B-ADMIN, B-USER. Passwords are generated by the operator in a password manager and never written into any report.
4.5 In-app setup by the registrants: A-SUPER invites A-ADMIN (company_admin), A-ENGMGR (engineering_manager), A-PM (project_manager), A-SITE (a non-all-projects role) and A-VICTIM (same). B-ADMIN (the registrant, super_admin) invites B-USER. If an invitation email does not arrive, use `admin-reset-password` to get a hand-delivered link.
4.6 Projects: A-ADMIN or A-SUPER creates synthetic projects A1 and A2 (empty, no real drawings or models); B-ADMIN creates B1. Members: A-PM, A-SITE and A-VICTIM on A1 only; B-USER on B1; A-ENGMGR and A-ADMIN rely on all-projects roles.
4.7 API keys: only the NEW kind. A-ADMIN creates one key scoped to A1 only. No legacy or broad-access key is created (see R4).
4.8 Revoking an unused invitation: `UPDATE company_registration_invites SET expires_at = NOW() WHERE invited_email = '<email>' AND used_at IS NULL;`
4.9 Clean-up after verification (needs separate approval to delete): deactivate all test users, revoke the key, leave the two companies in place and inactive. No deletion of any data without approval.

## 5. Verification execution plan
Source of truth: `docs/security/M4OS_PRODUCTION_VERIFICATION_CHECKLIST_2026-12-03.md`.
5.1 Claude through the real browser (a separate Chrome profile that has only test accounts; never the profile holding employee sign-ins; test passwords entered by the operator): L-1, L-2, L-3, L-5, L-4 (Register Company page with a made-up token), S-2, S-4, S-6, P-1 to P-4 (project lists and direct URLs), K-1 and K-5 (create and revoke in Developer Settings; key value never read), U-1 to U-3 where the UI exposes audit, X-1 to X-3 and X-5 (direct URLs of the other company's ids), W-1 to W-4.
5.2 Direct API requests (operator or IT run a short script from their own host; Claude analyses status codes): S-1 and S-3 exact timing and TOKEN_STALE, P-5 malformed id, K-2, K-3, K-6, X-4 (x-api-key requests; the key stays on the operator's host), U-4 counts. Claude does not hold bearer tokens or keys; the browser fetch route is used only for requests that need a session token and prints status codes only.
5.3 Database-level (operator, read-only SELECT output of counts and booleans only): table privilege and RLS flags (3.4); `used_at` and `used_company_id` set on the two invitations (counts, no hashes); production role isolation and RLS scripts 01, 02, 03 (still blocked until a host with database access runs them; not changed here).
5.4 Render logs (Claude reads): would-deny lines for P-2 and P-3; absence of `SECURITY_ALERT[redis-session-invalidation-failed]` and `SESSION_CHECK_UNAVAILABLE` during S-1 to S-6.
5.5 Record per test: ID, UTC time, account, request path, HTTP status, error code, pass or fail. Truncate ids to eight characters. Never record passwords, bearer or refresh tokens, API keys, invitation tokens, cookies, reset links or email contents.
5.6 Stop rule from the checklist stands; failure in S-1, S-3, U-3, U-4 or X-1 to X-4 stops the exercise and triggers the rollback review, with no improvised production change.

## 6. Outstanding risks
R1 Production database role isolation and RLS remain unproven (scripts 01 and 02 not run). Local tests do not establish production RLS correctness. This review does not close it.
R2 `app_user` privileges on the new table in production are unverified until 3.4; the likely failure is a 500 on registration (closed), fixable by a one-line grant under separate approval.
R3 Revocation is a manual database step; there is no administrator screen or API to list or revoke invitations.
R4 The checklist test K-4 (legacy unscoped key) cannot be run on synthetic companies without creating a broad-access key, which is prohibited. Legacy behaviour stays covered by local tests and production logs only.
R5 The registrant of Company B is `super_admin`, not `company_admin`, so B-ADMIN holds more privilege than the checklist intended. That makes the cross-company tests a harder test (a more powerful outsider), but a company_admin variant would need a ninth account.
R6 A leaked invitation token before use would let its holder create an extra synthetic tenant (enterprise plan, no limit). Mitigation: 7-day expiry, exact-email match, immediate revocation (4.8).
R7 Another full redeploy of four services; same procedure as today, previous release stays live if the pre-deploy fails.
R8 `PROJECT_ACCESS_MODE=log` still permits cross-project access; enforcement stays off until the verified role matrix.
R9 No monitored destination for the Redis security alert yet.

## 7. Recommendation: GO (conditional)
Conditions: written approval naming migration 106 and the four-service redeploy; backup confirmed; an authorised operator ready to run 4.1 to 4.2 and the 3.4 checks within the same working window; 108 and any other held migration stay held. NO-GO triggers: any RUN line other than 106 in the pre-deploy log, CI failure, a failed privilege or RLS check in 3.4.
