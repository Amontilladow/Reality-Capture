# Engineering Library and Private Vault: release note

Migration 108 is in apps/api/src/database/migrations/ and the ceiling is 108, so the pre-deploy runner applies it on the next deploy (additive: six new tables, existing data untouched). It has not been run against production yet.

## Deployment steps (require explicit authorization)
1. Set Render env vars: PLATFORM_OWNER_EMAILS, PLATFORM_OWNER_COMPANY_IDS (owner's company id). Leave ENGINEERING_TOOLS_PUBLIC=false.
2. Set PLATFORM_OWNER_EMAILS=moe.mk@proton.me,M.khateeb@m4contracting.com (comparison is case-insensitive; spelling confirmed by the owner on 2026-12-03, the original brief said m.khatib). Before deploying, confirm that exact address exists in the users table as an active, verified user in the owner company: `SELECT id,email,company_id,is_active,email_verified_at FROM users WHERE lower(email) IN ('moe.mk@proton.me','m.khateeb@m4contracting.com');` A mistyped address simply never matches, so the failure mode is that account is not an owner, never that someone else becomes one.
3. Done in the follow-up PR: 108 moved into migrations/ and APPROVED_MIGRATION_CEILING raised to 108.
4. Run apps/api/test/db/108_rls_verification.sql against a staging database.
5. R2: add a lifecycle rule expiring objects under `*/library-incoming/` and `platform-vault-incoming/` after 1 day; add bucket CORS allowing PUT from the web origin.
6. Merge, deploy, then smoke-test as owner and as a non-owner (vault routes must 404).

Rollback: docs/security/rollback/108_down.sql.
