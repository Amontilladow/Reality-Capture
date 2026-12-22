-- 133: Site Drawings can be filed under Main Contractor or Subcontractor (22 Dec 2026).
--
-- Migration 131 forbade any submission_type on a SITE_DRAWING row. The Site Drawings tab now has a
-- Main Contractor / Subcontractor row above the disciplines, so a Site Drawing may carry 'subcontractor'.
-- Rule kept simple: NULL means Main Contractor (every existing drawing, and every drawing that arrives from a
-- package import, so no backfill and no change to the import path). Only 'subcontractor' is ever stored.
-- Still no contractor_id on a Site Drawing. Other categories are unchanged.
ALTER TABLE site_drawings DROP CONSTRAINT IF EXISTS site_drawings_contractor_by_category;
ALTER TABLE site_drawings ADD CONSTRAINT site_drawings_contractor_by_category CHECK (coalesce(
  CASE document_category
    WHEN 'SITE_DRAWING'                THEN contractor_id IS NULL AND (submission_type IS NULL OR submission_type = 'subcontractor')
    WHEN 'MAIN_CONTRACTOR_MATERIAL'    THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor'
    WHEN 'MAIN_CONTRACTOR_CALCULATION' THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor'
    WHEN 'SUBCONTRACTOR_MATERIAL'      THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor'
    WHEN 'SUBCONTRACTOR_CALCULATION'   THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor'
    WHEN 'METHOD_STATEMENT'            THEN contractor_id IS NOT NULL AND submission_type IN ('main_contractor', 'subcontractor')
    ELSE false
  END, false));
