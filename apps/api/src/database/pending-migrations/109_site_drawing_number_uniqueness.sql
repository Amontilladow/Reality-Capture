-- ══════════════════════════════════════════════════════════════════════════
-- Migration 109: Drawing Number uniqueness, enforced in the database
--
-- Business rule: a Drawing Number is unique within a project's drawing
-- register, regardless of revision. "A-001 Rev 01" is never a second drawing
-- next to "A-001 Rev 00". Revisions live in site_drawing_revisions, under
-- the one site_drawings row (migration 072).
--
-- Scope is the PROJECT (site_drawings.project_id), not the company and not
-- global: every existing check and index is project-scoped, and different
-- projects (and different companies) legitimately reuse numbers such as
-- "A-001". Tenant isolation (RLS on company_id) is untouched.
--
-- "Same number" = whitespace runs collapsed, trimmed, case-insensitive. This
-- is the same normalisation as normalizeDrawingNumber() in
-- apps/api/src/modules/site-drawings/drawing-number.ts; keep the two in sync.
--
-- WHY THIS EXISTS: commit 4dafcd8 guarded only the manual register/rename
-- forms, in application code, "not a DB unique constraint" for fear of
-- failing against pre-existing duplicates, and left the bulk ZIP/PDF import
-- (exact-case, per-source lookup that auto-attached a second file as a new
-- revision), the sync service, "split as new drawing" and "resolve review"
-- unguarded. Nothing at the database level could catch any of them.
--
-- NON-DESTRUCTIVE: no row is updated, deleted or merged. If the register
-- already holds duplicates in some project, the unique INDEX is skipped (a
-- WARNING says how many groups) rather than failing the migration or touching
-- data; the TRIGGER below still rejects every NEW duplicate or rename-into-a-
-- duplicate, and leaves untouched rows (status changes, revisions) working
-- on the legacy duplicates. Re-run the DO block after the duplicates are
-- resolved by an explicit, reviewed data decision to get the index.
--
-- To list existing duplicates (read-only):
--   SELECT project_id, site_drawing_number_key(drawing_number) AS number_key,
--          count(*) AS drawings, array_agg(id ORDER BY created_at) AS drawing_ids,
--          array_agg(drawing_number ORDER BY created_at) AS as_entered
--   FROM site_drawings GROUP BY 1, 2 HAVING count(*) > 1;
-- ══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION site_drawing_number_key(num text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(btrim(regexp_replace(num, '\s+', ' ', 'g')))
$$;

-- Backstop for every write path, including ones that bypass the service's
-- claimDrawingNumber(). The advisory lock serialises concurrent inserts of
-- the same number in a project; under READ COMMITTED the EXISTS below then
-- sees the winner's committed row, so the loser is rejected.
CREATE OR REPLACE FUNCTION site_drawings_enforce_unique_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.project_id = OLD.project_id
     AND site_drawing_number_key(NEW.drawing_number) = site_drawing_number_key(OLD.drawing_number) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.project_id::text || '|drawing-number|' || site_drawing_number_key(NEW.drawing_number), 0));

  IF EXISTS (
    SELECT 1 FROM site_drawings d
    WHERE d.project_id = NEW.project_id
      AND site_drawing_number_key(d.drawing_number) = site_drawing_number_key(NEW.drawing_number)
      AND d.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Drawing number "%" already exists in this project''s register', NEW.drawing_number
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'site_drawings_project_number_unique';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_site_drawings_unique_number ON site_drawings;
CREATE TRIGGER trg_site_drawings_unique_number
  BEFORE INSERT OR UPDATE OF drawing_number, project_id ON site_drawings
  FOR EACH ROW EXECUTE FUNCTION site_drawings_enforce_unique_number();

DO $$
DECLARE
  dup_groups integer;
BEGIN
  SELECT count(*) INTO dup_groups FROM (
    SELECT 1 FROM site_drawings GROUP BY project_id, site_drawing_number_key(drawing_number) HAVING count(*) > 1
  ) t;

  IF dup_groups = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS site_drawings_project_number_unique
      ON site_drawings (project_id, site_drawing_number_key(drawing_number));
  ELSE
    RAISE WARNING 'site_drawings holds % duplicate drawing-number group(s); unique index NOT created and no data changed. The trigger still blocks new duplicates. See this file''s header for the read-only query that lists them.', dup_groups;
  END IF;
END $$;
