-- ══════════════════════════════════════════════════════════════════════════
-- Migration 131: Projects Documents Hub (Phase 1: database foundation)
--
-- The Site Drawing Hub register (site_drawings + site_drawing_revisions, migration 072) becomes the engine for
-- six document categories. Approved by the owner on 22 Dec 2026 (identity rules, migration design, contractor
-- registry, discipline excluded from identity). Additive: no table renamed, no row rewritten or deleted, no
-- existing stored value changed. Every existing row becomes a Site Drawing through the column default.
--
-- 1. project_contractors: one per-project contractor registry with stable ids.
--    * The main contractor / subcontractor already held in project settings (project_organizations, ONE row
--      per slot) are reused as LINKED entries: the registry points at that record and takes its name from it
--      (a trigger keeps the copy in step), so there is one source of contractor information. Extra
--      subcontractors, which project settings cannot hold, are registered directly.
--    * A rename keeps the id, so document history, share links and QR codes are unaffected.
--    * A contractor used by any document can only be deactivated: the foreign key below refuses its deletion.
--
-- 2. site_drawings gains document_category, contractor_id, submission_type.
--    * Safeguard 1 (database-level contractor validation): a composite foreign key
--      (contractor_id, project_id, submission_type) -> project_contractors(id, project_id, party_type) means a
--      document's contractor must belong to the SAME project and have the RIGHT party type; CHECKs tie the
--      party type to the category (Main Contractor categories -> main_contractor, Subcontractor categories ->
--      subcontractor, Method Statements -> either, chosen per document; Site Drawings -> none). A deactivated
--      contractor cannot be given to a new document (trigger). Category never changes once a document exists.
--
-- 3. Identity and uniqueness (migration 114 extended, Site Drawings behaviour unchanged):
--      SITE_DRAWING        : project + normalised number                 (exactly as before)
--      every other category: project + category + contractor + number    (discipline is not part of identity)
--    * Safeguard 2 (concurrent uploads): the trigger serialises same-identity writers on an advisory lock, and a
--      UNIQUE index is the final authority for the new categories (always created: no legacy rows exist).
--      The Site Drawings unique index is rebuilt as partial (WHERE document_category = 'SITE_DRAWING') with the
--      same name and the same "skip when legacy duplicates exist" safety as migration 114.
--    * Safeguard 3 (discipline conflicts) lives in the application resolver: an upload whose discipline tab
--      differs from the existing document's tab is stored for review (extraction_status CONFLICT), never
--      promoted and never superseding anything until a person decides.
--
--    The revision held for review records the discipline it claimed (site_drawing_revisions.proposed_discipline).
-- 4. site_document_discipline_tab(): read-only mapping of a stored discipline (or the code in the drawing
--    number) to a hub tab. CW -> Civil, ST -> Structural, ...; anything unrecognised -> OTHER. Nothing stored is
--    rewritten. Mirrors disciplineTabFor() in @engineeringos/types; keep the two in step.
--
-- APPLYING: one multi-statement query = one transaction (the runner's sql.unsafe). Idempotent statements.
-- Does not touch or depend on held migrations 127 and 128.
-- ══════════════════════════════════════════════════════════════════════════

-- ── 1. Contractor registry ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS project_contractors (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id               UUID         NOT NULL REFERENCES companies(id),
  project_id               UUID         NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  party_type               VARCHAR(20)  NOT NULL CHECK (party_type IN ('main_contractor', 'subcontractor')),
  -- For a linked entry this is a copy of project_organizations.name, kept in step by trigger; it also keeps the
  -- last known name if that settings record is ever removed (the link is then cleared, history stays).
  name                     VARCHAR(255) NOT NULL CHECK (btrim(name) <> ''),
  project_organization_id  UUID         REFERENCES project_organizations(id) ON DELETE SET NULL,
  is_active                BOOLEAN      NOT NULL DEFAULT true,
  deactivated_at           TIMESTAMPTZ,
  deactivated_by           UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_by               UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ  NOT NULL DEFAULT now(),
  -- Target of the documents' composite foreign key (same project + party type).
  CONSTRAINT project_contractors_identity_key UNIQUE (id, project_id, party_type)
);

CREATE UNIQUE INDEX IF NOT EXISTS project_contractors_org_link_unique
  ON project_contractors (project_organization_id) WHERE project_organization_id IS NOT NULL;
-- No two entries of one party type in a project with the same name (case/space-insensitive).
CREATE UNIQUE INDEX IF NOT EXISTS project_contractors_name_unique
  ON project_contractors (project_id, party_type, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));
CREATE INDEX IF NOT EXISTS idx_project_contractors_project ON project_contractors (project_id);

ALTER TABLE project_contractors ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_contractors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_contractors;
CREATE POLICY tenant_isolation ON project_contractors
  USING (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
              ELSE company_id = current_setting('app.current_company_id', true)::UUID END)
  WITH CHECK (CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
                   ELSE company_id = current_setting('app.current_company_id', true)::UUID END);
DROP POLICY IF EXISTS system_bypass ON project_contractors;
CREATE POLICY system_bypass ON project_contractors USING (current_setting('app.system_bypass', true) = 'true');

-- A linked entry must match its settings record: same project, same company, party type = slot.
CREATE OR REPLACE FUNCTION project_contractors_check_link() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE org RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Contractor project does not belong to this company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_contractors_project_company';
  END IF;
  IF NEW.project_organization_id IS NOT NULL THEN
    SELECT project_id, company_id, slot, name INTO org FROM project_organizations WHERE id = NEW.project_organization_id;
    IF NOT FOUND OR org.project_id <> NEW.project_id OR org.company_id <> NEW.company_id OR org.slot <> NEW.party_type THEN
      RAISE EXCEPTION 'Contractor link does not match the project settings record (project, company and type must match)'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'project_contractors_link_matches';
    END IF;
    -- One source: a linked entry always carries the settings name.
    IF org.name IS NOT NULL AND btrim(org.name) <> '' THEN NEW.name := org.name; END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.project_id <> OLD.project_id OR NEW.company_id <> OLD.company_id THEN
      RAISE EXCEPTION 'A contractor cannot move to another project' USING ERRCODE = 'check_violation', CONSTRAINT = 'project_contractors_project_fixed';
    END IF;
    IF NEW.is_active AND NOT OLD.is_active THEN NEW.deactivated_at := NULL; NEW.deactivated_by := NULL; END IF;
    IF NOT NEW.is_active AND OLD.is_active AND NEW.deactivated_at IS NULL THEN NEW.deactivated_at := now(); END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_contractors_check_link ON project_contractors;
CREATE TRIGGER trg_project_contractors_check_link
  BEFORE INSERT OR UPDATE ON project_contractors
  FOR EACH ROW EXECUTE FUNCTION project_contractors_check_link();

-- Project settings stay the source for the linked main contractor / subcontractor: a name set or changed there
-- creates or renames the linked registry entry (same id, so history, links and QR codes are kept).
-- SECURITY DEFINER is not used: the write runs in the caller's own tenant context, like the settings write.
CREATE OR REPLACE FUNCTION project_organizations_sync_contractor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.slot NOT IN ('main_contractor', 'subcontractor') OR NEW.name IS NULL OR btrim(NEW.name) = '' THEN
    RETURN NEW;
  END IF;
  UPDATE project_contractors SET name = NEW.name WHERE project_organization_id = NEW.id AND name IS DISTINCT FROM NEW.name;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM project_contractors WHERE project_organization_id = NEW.id) THEN
    -- An unlinked registry entry with the same name and type is adopted rather than duplicated.
    UPDATE project_contractors SET project_organization_id = NEW.id
     WHERE project_id = NEW.project_id AND party_type = NEW.slot AND project_organization_id IS NULL
       AND lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(btrim(regexp_replace(NEW.name, '\s+', ' ', 'g')));
    IF NOT FOUND THEN
      INSERT INTO project_contractors (company_id, project_id, party_type, name, project_organization_id)
      VALUES (NEW.company_id, NEW.project_id, NEW.slot, NEW.name, NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_organizations_sync_contractor ON project_organizations;
CREATE TRIGGER trg_project_organizations_sync_contractor
  AFTER INSERT OR UPDATE OF name, slot ON project_organizations
  FOR EACH ROW EXECUTE FUNCTION project_organizations_sync_contractor();

-- Seed: link the main contractor / subcontractor already named in project settings.
DO $$ BEGIN
  PERFORM set_config('app.system_bypass', 'true', true);
  INSERT INTO project_contractors (company_id, project_id, party_type, name, project_organization_id)
  SELECT po.company_id, po.project_id, po.slot, btrim(po.name), po.id
  FROM project_organizations po
  WHERE po.slot IN ('main_contractor', 'subcontractor') AND po.name IS NOT NULL AND btrim(po.name) <> ''
    AND NOT EXISTS (SELECT 1 FROM project_contractors pc WHERE pc.project_organization_id = po.id)
  ON CONFLICT DO NOTHING;
  PERFORM set_config('app.system_bypass', '', true);
END $$;

-- ── 2. Document category and contractor on the register ───────────────────
ALTER TABLE site_drawings
  ADD COLUMN IF NOT EXISTS document_category VARCHAR(40) NOT NULL DEFAULT 'SITE_DRAWING',
  ADD COLUMN IF NOT EXISTS contractor_id     UUID,
  ADD COLUMN IF NOT EXISTS submission_type   VARCHAR(20);

DO $$ BEGIN
  ALTER TABLE site_drawings ADD CONSTRAINT site_drawings_document_category_check CHECK (document_category IN (
    'SITE_DRAWING', 'MAIN_CONTRACTOR_MATERIAL', 'SUBCONTRACTOR_MATERIAL',
    'MAIN_CONTRACTOR_CALCULATION', 'SUBCONTRACTOR_CALCULATION', 'METHOD_STATEMENT'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Contractor and party type are required outside Site Drawings, absent on Site Drawings, and the party type
-- follows the category (Method Statements: either, as the document's submission type).
DO $$ BEGIN
  -- coalesce(..., false): a NULL comparison must fail the check, never pass it (a NULL submission_type would also
  -- switch the composite foreign key off, MATCH SIMPLE).
  ALTER TABLE site_drawings ADD CONSTRAINT site_drawings_contractor_by_category CHECK (coalesce(
    CASE document_category
      WHEN 'SITE_DRAWING'                THEN contractor_id IS NULL AND submission_type IS NULL
      WHEN 'MAIN_CONTRACTOR_MATERIAL'    THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor'
      WHEN 'MAIN_CONTRACTOR_CALCULATION' THEN contractor_id IS NOT NULL AND submission_type = 'main_contractor'
      WHEN 'SUBCONTRACTOR_MATERIAL'      THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor'
      WHEN 'SUBCONTRACTOR_CALCULATION'   THEN contractor_id IS NOT NULL AND submission_type = 'subcontractor'
      WHEN 'METHOD_STATEMENT'            THEN contractor_id IS NOT NULL AND submission_type IN ('main_contractor', 'subcontractor')
      ELSE false
    END, false));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Safeguard 1: same project + right party type, enforced by the database. ON DELETE RESTRICT = a contractor
-- used by any document cannot be deleted (deactivate it instead); its project and type cannot change either.
DO $$ BEGIN
  ALTER TABLE site_drawings ADD CONSTRAINT site_drawings_contractor_fk
    FOREIGN KEY (contractor_id, project_id, submission_type)
    REFERENCES project_contractors (id, project_id, party_type) ON UPDATE RESTRICT ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_site_drawings_contractor ON site_drawings (contractor_id) WHERE contractor_id IS NOT NULL;

-- Safeguard 3 support: the discipline an upload claimed when it was held for review because it differed from its
-- document's tab. Lets the review show both and lets "split as separate document" keep the uploader's tab.
ALTER TABLE site_drawing_revisions ADD COLUMN IF NOT EXISTS proposed_discipline VARCHAR(100);

-- Category is fixed once a document exists; a deactivated contractor cannot be given to a document.
CREATE OR REPLACE FUNCTION site_drawings_guard_category_contractor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.document_category IS DISTINCT FROM OLD.document_category THEN
    RAISE EXCEPTION 'A document''s category cannot be changed once it exists'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'site_drawings_category_fixed';
  END IF;
  IF NEW.contractor_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.contractor_id IS DISTINCT FROM OLD.contractor_id) THEN
    IF NOT EXISTS (SELECT 1 FROM project_contractors WHERE id = NEW.contractor_id AND is_active) THEN
      -- The FK reports a missing contractor; this reports a deactivated (or invisible) one.
      IF EXISTS (SELECT 1 FROM project_contractors WHERE id = NEW.contractor_id) THEN
        RAISE EXCEPTION 'This contractor is deactivated and cannot be used for new documents'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'site_drawings_contractor_active';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_site_drawings_guard_category_contractor ON site_drawings;
CREATE TRIGGER trg_site_drawings_guard_category_contractor
  BEFORE INSERT OR UPDATE OF document_category, contractor_id ON site_drawings
  FOR EACH ROW EXECUTE FUNCTION site_drawings_guard_category_contractor();

-- ── 3. Identity and uniqueness ────────────────────────────────────────────
-- Same normalisation and same lock key as migration 114 for Site Drawings, so app paths that still take the
-- old key (lockDrawingNumber for a Site Drawing) serialise with this trigger exactly as before.
CREATE OR REPLACE FUNCTION site_drawings_enforce_unique_number() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  num_key text := site_drawing_number_key(NEW.drawing_number);
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.project_id = OLD.project_id
     AND NEW.document_category = OLD.document_category
     AND NEW.contractor_id IS NOT DISTINCT FROM OLD.contractor_id
     AND num_key = site_drawing_number_key(OLD.drawing_number) THEN
    RETURN NEW;
  END IF;

  IF NEW.document_category = 'SITE_DRAWING' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.project_id::text || '|drawing-number|' || num_key, 0));
    IF EXISTS (
      SELECT 1 FROM site_drawings d
      WHERE d.project_id = NEW.project_id AND d.document_category = 'SITE_DRAWING'
        AND site_drawing_number_key(d.drawing_number) = num_key AND d.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'Drawing number "%" already exists in this project''s register', NEW.drawing_number
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'site_drawings_project_number_unique';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(
      NEW.project_id::text || '|document-number|' || NEW.document_category || '|' || coalesce(NEW.contractor_id::text, '') || '|' || num_key, 0));
    IF EXISTS (
      SELECT 1 FROM site_drawings d
      WHERE d.project_id = NEW.project_id AND d.document_category = NEW.document_category
        AND d.contractor_id = NEW.contractor_id
        AND site_drawing_number_key(d.drawing_number) = num_key AND d.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'Document number "%" already exists for this contractor in this category', NEW.drawing_number
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'site_documents_identity_unique';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_site_drawings_unique_number ON site_drawings;
CREATE TRIGGER trg_site_drawings_unique_number
  BEFORE INSERT OR UPDATE OF drawing_number, project_id, document_category, contractor_id ON site_drawings
  FOR EACH ROW EXECUTE FUNCTION site_drawings_enforce_unique_number();

DO $$
DECLARE
  dup_groups integer;
BEGIN
  LOCK TABLE site_drawings IN SHARE ROW EXCLUSIVE MODE;
  PERFORM set_config('app.system_bypass', 'true', true);

  -- Site Drawings: the same index as migration 114, now limited to Site Drawings rows (identical coverage today:
  -- every existing row is a Site Drawing). Same safety: skipped, with a warning, while legacy duplicates exist.
  SELECT count(*) INTO dup_groups FROM (
    SELECT 1 FROM site_drawings WHERE document_category = 'SITE_DRAWING'
    GROUP BY project_id, site_drawing_number_key(drawing_number) HAVING count(*) > 1
  ) t;
  DROP INDEX IF EXISTS site_drawings_project_number_unique;
  IF dup_groups = 0 THEN
    CREATE UNIQUE INDEX site_drawings_project_number_unique
      ON site_drawings (project_id, site_drawing_number_key(drawing_number)) WHERE document_category = 'SITE_DRAWING';
  ELSE
    RAISE WARNING 'site_drawings holds % duplicate drawing-number group(s); Site Drawings unique index NOT created and no data changed. The trigger still blocks new duplicates.', dup_groups;
  END IF;

  -- Every other category: the final authority for identity (safeguard 2). No legacy rows, so always created.
  CREATE UNIQUE INDEX IF NOT EXISTS site_documents_identity_unique
    ON site_drawings (project_id, document_category, contractor_id, site_drawing_number_key(drawing_number))
    WHERE document_category <> 'SITE_DRAWING';

  PERFORM set_config('app.system_bypass', '', true);
END $$;

-- ── 4. Discipline tabs (read-only mapping; nothing stored is rewritten) ───
CREATE OR REPLACE FUNCTION site_document_discipline_tab(discipline text, drawing_number text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN code IN ('CW', 'CV', 'CI', 'CIV', 'CL', 'C', 'CIVIL') THEN 'CIVIL'
    WHEN code IN ('ST', 'STR', 'SE', 'S', 'STRUCTURAL', 'STRUCTURE') THEN 'STRUCTURAL'
    WHEN code IN ('AR', 'ARC', 'ARCH', 'A', 'ARCHITECTURAL', 'ARCHITECTURE') THEN 'ARCHITECTURAL'
    WHEN code IN ('MEP', 'ME', 'MP', 'EL', 'ELE', 'ELV', 'PL', 'PH', 'HV', 'HVAC', 'FF', 'FP', 'FA', 'M', 'E', 'P',
                  'MECHANICAL', 'ELECTRICAL', 'PLUMBING') THEN 'MEP'
    WHEN code IN ('ID', 'IN', 'INT', 'INTERIOR', 'INTERIOR DESIGN') THEN 'ID'
    ELSE 'OTHER'
  END
  FROM (SELECT upper(btrim(regexp_replace(coalesce(
    nullif(btrim(discipline), ''),
    substring(drawing_number from '(?i)(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)'),
    ''), '\s+', ' ', 'g'))) AS code) c
$$;

-- New categories store their discipline as a tab the category offers (Site Drawings keep free text / codes).
DO $$ BEGIN
  ALTER TABLE site_drawings ADD CONSTRAINT site_drawings_discipline_by_category CHECK (coalesce(
    CASE document_category
      WHEN 'SITE_DRAWING' THEN true
      WHEN 'MAIN_CONTRACTOR_MATERIAL'    THEN site_document_discipline_tab(discipline, NULL) IN ('CIVIL', 'MEP')
      WHEN 'SUBCONTRACTOR_MATERIAL'      THEN site_document_discipline_tab(discipline, NULL) IN ('CIVIL', 'MEP')
      WHEN 'MAIN_CONTRACTOR_CALCULATION' THEN site_document_discipline_tab(discipline, NULL) IN ('STRUCTURAL', 'MEP')
      WHEN 'SUBCONTRACTOR_CALCULATION'   THEN site_document_discipline_tab(discipline, NULL) IN ('STRUCTURAL', 'MEP')
      WHEN 'METHOD_STATEMENT'            THEN site_document_discipline_tab(discipline, NULL) IN ('CIVIL', 'MEP')
      ELSE false
    END, false));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_site_drawings_category_tab
  ON site_drawings (project_id, document_category, site_document_discipline_tab(discipline, drawing_number));
