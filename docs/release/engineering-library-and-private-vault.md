# Engineering Library and Private Vault: release note

Migration 108 is STAGED in apps/api/src/database/pending-migrations/. It has not been run anywhere.

## Deployment steps (require explicit authorization)
1. Set Render env vars: PLATFORM_OWNER_EMAILS, PLATFORM_OWNER_COMPANY_IDS (owner's company id). Leave ENGINEERING_TOOLS_PUBLIC=false.
2. Verify m.khatib@m4contracting.com against the users table before adding it to PLATFORM_OWNER_EMAILS.
3. Review 108, then move it to src/database/migrations/ and raise APPROVED_MIGRATION_CEILING to 108 in the same PR.
4. Run apps/api/test/db/108_rls_verification.sql against a staging database.
5. R2: add a lifecycle rule expiring objects under `*/library-incoming/` and `platform-vault-incoming/` after 1 day; add bucket CORS allowing PUT from the web origin.
6. Merge, deploy, then smoke-test as owner and as a non-owner (vault routes must 404).

Rollback: docs/security/rollback/108_down.sql.
