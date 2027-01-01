-- 150: indexes for three ON DELETE CASCADE columns that deleting a BIM model looks up once per element or per material.
-- Without them each lookup reads the whole table, every company's rows included. Additive. Rollback:
--   DROP INDEX idx_element_materials_material; DROP INDEX idx_doc_links_element; DROP INDEX idx_capture_element_links_element;
BEGIN;

CREATE INDEX IF NOT EXISTS idx_element_materials_material ON bim_element_materials (material_id);
CREATE INDEX IF NOT EXISTS idx_doc_links_element ON document_links (element_id) WHERE element_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_capture_element_links_element ON capture_element_links (element_id);

COMMIT;
