# Engineering Library and Private Vault: release note

Migration 108 is STAGED in apps/api/src/database/pending-migrations/. It has not been run anywhere.

## Deployment steps (require explicit authorization)
1. Set Render env vars: PLATFORM_OWNER_EMAILS, PLATFORM_OWNER_COMPANY_IDS (owner's company id). Leave ENGINEERING_TOOLS_PUBLIC=false.
2. Set PLATFORM_OWNER_EMAILS=moe.mk@proton.me,M.khateeb@m4contracting.com (comparison is case-insensitive; spelling confirmed by the owner on 2026-12-03, the original brief said m.khatib). Before deploying, confirm that exact address exists in the users table as an active, verified user in the owner company: `SELECT id,email,company_id,is_active,email_verified_at FROM users WHERE lower(email) IN ('moe.mk@proton.me','m.khateeb@m4contracting.com');` A mistyped address simply never matches, so the failure mode is that account is not an owner, never that someone else becomes one.
3. Review 108, then move it to src/database/migrations/ and raise APPROVED_MIGRATION_CEILING to 108 in the same PR.
4. Run apps/api/test/db/108_rls_verification.sql against a staging database.
5. R2: add a lifecycle rule expiring objects under `*/library-incoming/` and `platform-vault-incoming/` after 1 day; add bucket CORS allowing PUT from the web origin.
6. Merge, deploy, then smoke-test as owner and as a non-owner (vault routes must 404).

Rollback: docs/security/rollback/108_down.sql.
