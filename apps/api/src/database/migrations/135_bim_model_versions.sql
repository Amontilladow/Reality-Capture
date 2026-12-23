BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 135: edited IFC models are saved as new model versions.
--
-- Editing a model in the BIM viewer never overwrites its IFC file: the edits are applied to a copy, which becomes
-- a new bim_models row linked to the one it was edited from.
--
--   * parent_model_id: the version this one was edited from (NULL for an uploaded model).
--   * root_model_id:   the first upload of the chain, so every version of one model can be listed together.
--   * edit_set:        the edits that produced this version, as sent by the viewer (audit trail, re-runnable).
--   * edit_note:       the user's note for the version.
--   * edit_report:     what the IFC service actually applied or skipped, per edit.
--   * edited_by:       who saved the edits.
--
-- Additive only: six nullable columns and one index. No existing row is changed; bim_models.version (from 001)
-- already exists and stays 1 for uploads.
-- Rollback: DROP INDEX idx_bim_models_root; ALTER TABLE bim_models DROP COLUMN parent_model_id, DROP COLUMN root_model_id,
--   DROP COLUMN edit_set, DROP COLUMN edit_note, DROP COLUMN edit_report, DROP COLUMN edited_by;
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS parent_model_id UUID REFERENCES bim_models(id) ON DELETE SET NULL;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS root_model_id   UUID REFERENCES bim_models(id) ON DELETE SET NULL;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS edit_set        JSONB;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS edit_note       TEXT;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS edit_report     JSONB;
ALTER TABLE bim_models ADD COLUMN IF NOT EXISTS edited_by       UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_bim_models_root ON bim_models(root_model_id) WHERE root_model_id IS NOT NULL;

COMMIT;
