-- Rollback for migration 113 (M4OS Share stored transfers). Drops ONLY the table 113 created.
-- Stored-share objects in the bucket are ciphertext nobody can open without the links' keys, but they still
-- occupy space: remove the `p2p-shares/` prefix from the bucket separately, and only deliberately.
-- Also lower APPROVED_MIGRATION_CEILING back to 112 in the same change, or the next deploy re-applies 113.
BEGIN;
DROP TABLE IF EXISTS share_transfers;
DELETE FROM _migrations WHERE filename = '113_share_transfers.sql';
COMMIT;
