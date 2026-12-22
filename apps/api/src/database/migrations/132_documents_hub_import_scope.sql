-- ════════════════════════════════════════════════════════════════════════════
-- 132: Projects Documents Hub, ZIP import per category (additive).
--
-- An import batch now records which category it fills and, outside Site Drawings, the contractor, the submission
-- type and the discipline tab the person chose. The background worker reads these from the batch row, so a retry
-- or a restarted worker always imports into the same category and never falls back to Site Drawings.
--
-- Additive only: four columns, two CHECKs and one composite foreign key on site_drawing_import_batches. Every
-- existing batch becomes a Site Drawings batch (the default), which is what it was. No row in site_drawings is
-- touched. The same rules as site_drawings (migration 131) apply: contractor required outside Site Drawings,
-- absent on Site Drawings, of the right party type, and on the same project (composite key).
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE site_drawing_import_batches ADD COLUMN IF NOT EXISTS document_category VARCHAR(40) NOT NULL DEFAULT 'SITE_DRAWING';
ALTER TABLE site_drawing_import_batches ADD COLUMN IF NOT EXISTS contractor_id UUID;
ALTER TABLE site_drawing_import_batches ADD COLUMN IF NOT EXISTS submission_type VARCHAR(30);
ALTER TABLE site_drawing_import_batches ADD COLUMN IF NOT EXISTS discipline VARCHAR(100);

DO $$ BEGIN
  ALTER TABLE site_drawing_import_batches ADD CONSTRAINT site_drawing_import_batches_category_check CHECK (document_category IN (
    'SITE_DRAWING', 'MAIN_CONTRACTOR_MATERIAL', 'SUBCONTRACTOR_MATERIAL',
    'MAIN_CONTRACTOR_CALCULATION', 'SUBCONTRACTOR_CALCULATION', 'METHOD_STATEMENT'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  -- coalesce(..., false): a NULL comparison fails the check (a NULL submission_type would switch the key off).
  ALTER TABLE site_drawing_import_batches ADD CONSTRAINT site_drawing_import_batches_contractor_by_category CHECK (coalesce(
    CASE document_category
      WHEN 'SITE_DRAWING'                THEN contractor_id IS NULL AND submission_type IS NULL
      WHEN 'MAIN_CONTRACTOR_MATERIAL'    THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor' AND discipline IS NOT NULL
      WHEN 'MAIN_CONTRACTOR_CALCULATION' THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor' AND discipline IS NOT NULL
      WHEN 'SUBCONTRACTOR_MATERIAL'      THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor' AND discipline IS NOT NULL
      WHEN 'SUBCONTRACTOR_CALCULATION'   THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor' AND discipline IS NOT NULL
      WHEN 'METHOD_STATEMENT'            THEN contractor_id IS NOT NULL AND submission_type IN ('main_contractor', 'subcontractor') AND discipline IS NOT NULL
      ELSE false
    END, false));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  -- Same project and right party type, as on site_drawings; a contractor with import batches cannot be deleted.
  ALTER TABLE site_drawing_import_batches ADD CONSTRAINT site_drawing_import_batches_contractor_fk
    FOREIGN KEY (contractor_id, project_id, submission_type) REFERENCES project_contractors (id, project_id, party_type)
    ON UPDATE RESTRICT ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_site_drawing_import_batches_contractor ON site_drawing_import_batches (contractor_id) WHERE contractor_id IS NOT NULL;
