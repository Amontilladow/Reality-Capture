-- Rollback for migration 108 (Engineering Library + Private Vault). Drops ONLY the objects 108 created.
-- Run only after confirming no Library/Vault data needs keeping: this deletes the metadata rows. Objects in
-- storage are not touched by SQL; remove the `*/library/`, `*/library-incoming/`, `platform-vault/` and
-- `platform-vault-incoming/` prefixes from the bucket separately, and only deliberately.
BEGIN;
DROP TABLE IF EXISTS platform_vault_audit;
DROP TABLE IF EXISTS platform_vault_files;
DROP TABLE IF EXISTS platform_vault_folders;
DROP TABLE IF EXISTS library_document_versions;
DROP TABLE IF EXISTS library_documents;
DROP TABLE IF EXISTS library_categories;
DELETE FROM _migrations WHERE filename = '108_engineering_library_and_private_vault.sql';
COMMIT;
