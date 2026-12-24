BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 137: Engineering Drawing Assurance & Release (EDAR), 24 Dec 2026.
--
-- A consultant's Code A / B no longer makes a Site Drawing available to the Construction Team. Only an explicit,
-- authorised M4 Engineering release does. This migration extends the EXISTING Projects Documents Hub register
-- (site_drawings / site_drawing_revisions); it does not create a second document system.
--
--   * site_drawing_revisions.m4_release_status: the M4 engineering release status of a CURRENT Site Drawing revision,
--     kept apart from the consultant's status (workflow_status). NULL = not applicable (another document category,
--     or a superseded revision: history).
--   * edar_project_settings: per project, what Code A and Code B mean, the 24-hour SLA and its reminder steps, the
--     working-hours calendar, the designated responsible reviewer.
--   * drawing_review_cycles: one engineering review cycle per current revision (opened automatically, closed when the
--     revision is released, superseded or replaced). Holds the SLA clock, which reassignment never resets.
--   * drawing_comments + drawing_comment_applicability: a consultant comment registered ONCE (drawing or package
--     level) and tracked against every drawing it applies to (assignment, rectification, verification, closure).
--   * drawing_review_evidence: responses' files (revised drawing, supporting evidence). Originals are never touched.
--   * drawing_release_records: the immutable, revision-specific M4 Engineering Release. Only invalidation fields can
--     ever be filled in, once; a row cannot be deleted while its revision exists.
--   * drawing_review_events: the audit trail of every workflow transition.
--   * edar_backfill_runs: reconciliation report of the backfill below.
--
-- Triggers keep the release status honest on EVERY path that changes a register (manual upload, ZIP import,
-- SharePoint sync, revision-conflict resolution, bulk status): a new current revision opens a review cycle; a
-- superseded revision loses its release; a consultant status change on a released revision invalidates the release.
-- A guard trigger refuses m4_release_status = 'RELEASED' unless an active release record exists for that revision.
--
-- Backfill (idempotent, re-runnable): every CURRENT Site Drawing revision gets a review cycle.
--   Code A / B          -> Pending Engineering Review (origin 'backfill', no SLA clock: these never had a submission)
--   C, D, under review  -> On Hold, awaiting consultant approval
--   No historic M4 release is created: the database holds no M4 engineering release evidence before this migration,
--   and none is fabricated. Existing rows, files, revisions, timestamps, identity rules and share links are unchanged.
--
-- Rollback (reversible):
--   DROP TRIGGER edar_current_revision_changed ON site_drawings;
--   DROP TRIGGER edar_revision_superseded ON site_drawing_revisions;
--   DROP TRIGGER edar_consultant_status_changed ON site_drawing_revisions;
--   DROP TRIGGER edar_release_status_guard ON site_drawing_revisions;
--   DROP TABLE edar_backfill_runs, drawing_review_events, drawing_review_evidence, drawing_comment_applicability,
--              drawing_comments, drawing_release_records, drawing_review_cycles, edar_counters, edar_project_settings;
--   DROP FUNCTION edar_open_cycle, edar_retire_revision, edar_on_current_revision, edar_on_superseded,
--                 edar_on_consultant_status, edar_guard_release_status, edar_release_record_immutable,
--                 edar_next_ref, edar_is_consultant_approved, edar_backfill;
--   ALTER TABLE site_drawing_revisions DROP COLUMN m4_release_status;
-- ══════════════════════════════════════════════════════════════════════════

-- ── Release status on the revision ──────────────────────────────────────────
ALTER TABLE site_drawing_revisions ADD COLUMN IF NOT EXISTS m4_release_status VARCHAR(30);
ALTER TABLE site_drawing_revisions DROP CONSTRAINT IF EXISTS site_drawing_revisions_m4_release_status_check;
ALTER TABLE site_drawing_revisions ADD CONSTRAINT site_drawing_revisions_m4_release_status_check CHECK (
  m4_release_status IS NULL OR m4_release_status IN (
    'PENDING_REVIEW', 'UNDER_REVIEW', 'UNDER_RECTIFICATION', 'PENDING_VERIFICATION', 'ON_HOLD', 'RELEASED', 'REVIEW_REQUIRED'));
CREATE INDEX IF NOT EXISTS idx_site_drawing_revisions_m4_status ON site_drawing_revisions (project_id, m4_release_status) WHERE m4_release_status IS NOT NULL;

-- ── Per-project settings ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS edar_project_settings (
  project_id              UUID        PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  company_id              UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code_a_label            VARCHAR(120) NOT NULL DEFAULT 'Code A: Approved',
  code_a_description      TEXT,
  code_b_label            VARCHAR(120) NOT NULL DEFAULT 'Code B: Approved with comments',
  code_b_description      TEXT,
  sla_hours               INTEGER     NOT NULL DEFAULT 24 CHECK (sla_hours BETWEEN 1 AND 720),
  reminder_hours          INTEGER     NOT NULL DEFAULT 12 CHECK (reminder_hours >= 1),
  escalation_hours        INTEGER     NOT NULL DEFAULT 20 CHECK (escalation_hours >= 1),
  working_hours_enabled   BOOLEAN     NOT NULL DEFAULT false,
  working_days            SMALLINT[]  NOT NULL DEFAULT '{1,2,3,4,5}',
  working_start           TIME        NOT NULL DEFAULT '08:00',
  working_end             TIME        NOT NULL DEFAULT '17:00',
  time_zone               VARCHAR(64) NOT NULL DEFAULT 'Asia/Dubai',
  default_reviewer_id     UUID        REFERENCES users(id) ON DELETE SET NULL,
  updated_by              UUID        REFERENCES users(id) ON DELETE SET NULL,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT edar_settings_steps CHECK (reminder_hours < escalation_hours AND escalation_hours < sla_hours),
  CONSTRAINT edar_settings_hours CHECK (working_start < working_end)
);

-- ── Per-project reference counters (comment and release references) ────────
CREATE TABLE IF NOT EXISTS edar_counters (
  company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id  UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind        VARCHAR(20) NOT NULL CHECK (kind IN ('comment', 'release')),
  last_value  INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, kind)
);

-- ── Review cycles ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS drawing_review_cycles (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id               UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id               UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id               UUID        NOT NULL REFERENCES site_drawings(id) ON DELETE CASCADE,
  revision_id              UUID        NOT NULL REFERENCES site_drawing_revisions(id) ON DELETE CASCADE,
  status                   VARCHAR(30) NOT NULL CHECK (status IN (
    'PENDING_REVIEW', 'UNDER_REVIEW', 'UNDER_RECTIFICATION', 'PENDING_VERIFICATION', 'ON_HOLD', 'RELEASED', 'REVIEW_REQUIRED')),
  origin                   VARCHAR(20) NOT NULL CHECK (origin IN ('upload', 'new_revision', 'backfill', 'reopened')),
  hold_kind                VARCHAR(20) CHECK (hold_kind IN ('consultant', 'engineering')),
  hold_reason              TEXT,
  hold_clarification       TEXT,
  consultant_status        site_drawing_workflow_status_enum,
  submitted_by             UUID        REFERENCES users(id) ON DELETE SET NULL,
  submitted_at             TIMESTAMPTZ,
  submission_note          TEXT,
  sla_due_at               TIMESTAMPTZ,
  reminder_due_at          TIMESTAMPTZ,
  escalation_due_at        TIMESTAMPTZ,
  reminder_sent_at         TIMESTAMPTZ,
  escalation_sent_at       TIMESTAMPTZ,
  overdue_sent_at          TIMESTAMPTZ,
  first_disposition_at     TIMESTAMPTZ,
  first_disposition_by     UUID        REFERENCES users(id) ON DELETE SET NULL,
  responsible_reviewer_id  UUID        REFERENCES users(id) ON DELETE SET NULL,
  closed_at                TIMESTAMPTZ,
  closed_reason            VARCHAR(20) CHECK (closed_reason IN ('released', 'superseded', 'replaced')),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One open cycle per revision.
CREATE UNIQUE INDEX IF NOT EXISTS drawing_review_cycles_one_open ON drawing_review_cycles (revision_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drawing_review_cycles_project ON drawing_review_cycles (project_id, status) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drawing_review_cycles_sla ON drawing_review_cycles (sla_due_at) WHERE closed_at IS NULL AND sla_due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_drawing_review_cycles_drawing ON drawing_review_cycles (drawing_id, created_at DESC);

-- ── Consultant comments (registered once) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS drawing_comments (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id             UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  comment_ref            VARCHAR(30) NOT NULL,
  scope                  VARCHAR(10) NOT NULL CHECK (scope IN ('drawing', 'package')),
  package_label          VARCHAR(300),
  import_batch_id        UUID        REFERENCES site_drawing_import_batches(id) ON DELETE SET NULL,
  applies_to_entire_package BOOLEAN  NOT NULL DEFAULT false,
  original_text          TEXT        NOT NULL CHECK (char_length(original_text) BETWEEN 1 AND 8000),
  page_ref               VARCHAR(50),
  location_ref           VARCHAR(300),
  discipline             VARCHAR(100),
  required_action        TEXT,
  created_by             UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT drawing_comments_package_label CHECK (scope = 'drawing' OR package_label IS NOT NULL OR import_batch_id IS NOT NULL),
  UNIQUE (project_id, comment_ref)
);

-- One row per (comment, affected drawing revision): a package comment closes only when every row closes.
CREATE TABLE IF NOT EXISTS drawing_comment_applicability (
  id                         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                 UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id                 UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  comment_id                 UUID        NOT NULL REFERENCES drawing_comments(id) ON DELETE CASCADE,
  drawing_id                 UUID        NOT NULL REFERENCES site_drawings(id) ON DELETE CASCADE,
  revision_id                UUID        NOT NULL REFERENCES site_drawing_revisions(id) ON DELETE CASCADE,
  cycle_id                   UUID        NOT NULL REFERENCES drawing_review_cycles(id) ON DELETE CASCADE,
  status                     VARCHAR(30) NOT NULL DEFAULT 'OPEN' CHECK (status IN (
    'OPEN', 'ASSIGNED', 'PENDING_VERIFICATION', 'VERIFIED', 'CLOSED_NO_CHANGE', 'SUPERSEDED')),
  responsible_discipline     VARCHAR(100),
  assigned_to                UUID        REFERENCES users(id) ON DELETE SET NULL,
  assigned_by                UUID        REFERENCES users(id) ON DELETE SET NULL,
  assigned_at                TIMESTAMPTZ,
  instructions               TEXT,
  due_date                   DATE,
  requires_drawing_change    BOOLEAN     NOT NULL DEFAULT false,
  requires_external_approval BOOLEAN     NOT NULL DEFAULT false,
  external_approval_status   VARCHAR(20) NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (external_approval_status IN ('NOT_REQUIRED', 'PENDING', 'OBTAINED')),
  external_approval_ref      VARCHAR(300),
  response_text              TEXT,
  justification              TEXT,
  rectified_by               UUID        REFERENCES users(id) ON DELETE SET NULL,
  submitted_for_verification_at TIMESTAMPTZ,
  verified_by                UUID        REFERENCES users(id) ON DELETE SET NULL,
  verified_at                TIMESTAMPTZ,
  verification_note          TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (comment_id, revision_id),
  -- The person who rectified an action is never its sole verifier.
  CONSTRAINT drawing_comment_applicability_independent CHECK (verified_by IS NULL OR rectified_by IS NULL OR verified_by <> rectified_by),
  -- Closed without a drawing change needs a written engineering justification.
  CONSTRAINT drawing_comment_applicability_justified CHECK (status <> 'CLOSED_NO_CHANGE' OR coalesce(char_length(justification), 0) > 0),
  -- An external approval that is required must be obtained before verification.
  CONSTRAINT drawing_comment_applicability_external CHECK (status <> 'VERIFIED' OR NOT requires_external_approval OR external_approval_status = 'OBTAINED')
);
CREATE INDEX IF NOT EXISTS idx_dca_cycle ON drawing_comment_applicability (cycle_id);
CREATE INDEX IF NOT EXISTS idx_dca_comment ON drawing_comment_applicability (comment_id);
CREATE INDEX IF NOT EXISTS idx_dca_assignee ON drawing_comment_applicability (assigned_to) WHERE status IN ('ASSIGNED', 'PENDING_VERIFICATION');
CREATE INDEX IF NOT EXISTS idx_dca_project_status ON drawing_comment_applicability (project_id, status);

CREATE TABLE IF NOT EXISTS drawing_review_evidence (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id        UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  applicability_id  UUID        NOT NULL REFERENCES drawing_comment_applicability(id) ON DELETE CASCADE,
  kind              VARCHAR(20) NOT NULL CHECK (kind IN ('revised_drawing', 'supporting')),
  storage_key       VARCHAR(1000) NOT NULL,
  original_filename VARCHAR(500) NOT NULL,
  file_size_bytes   BIGINT,
  uploaded_by       UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_drawing_review_evidence_app ON drawing_review_evidence (applicability_id);

-- ── Immutable release records ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS drawing_release_records (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id            UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id            UUID        NOT NULL REFERENCES site_drawings(id) ON DELETE CASCADE,
  revision_id           UUID        NOT NULL REFERENCES site_drawing_revisions(id) ON DELETE CASCADE,
  cycle_id              UUID        NOT NULL REFERENCES drawing_review_cycles(id) ON DELETE CASCADE,
  release_ref           VARCHAR(40) NOT NULL,
  drawing_number        VARCHAR(200) NOT NULL,
  revision_number       VARCHAR(50) NOT NULL,
  consultant_status     site_drawing_workflow_status_enum NOT NULL,
  reviewer_id           UUID        REFERENCES users(id) ON DELETE SET NULL,
  reviewer_name         VARCHAR(255) NOT NULL,
  authorized_by         UUID        REFERENCES users(id) ON DELETE SET NULL,
  authorized_role       VARCHAR(60) NOT NULL,
  release_mode          VARCHAR(20) NOT NULL CHECK (release_mode IN ('direct', 'after_actions')),
  verification_summary  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  note                  TEXT,
  released_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  invalidated_at        TIMESTAMPTZ,
  invalidated_reason    TEXT,
  invalidated_by_revision_id UUID   REFERENCES site_drawing_revisions(id) ON DELETE SET NULL,
  UNIQUE (project_id, release_ref)
);
CREATE UNIQUE INDEX IF NOT EXISTS drawing_release_records_one_active ON drawing_release_records (revision_id) WHERE invalidated_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drawing_release_records_drawing ON drawing_release_records (drawing_id, released_at DESC);

CREATE TABLE IF NOT EXISTS drawing_review_events (
  id            BIGSERIAL   PRIMARY KEY,
  company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id    UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id    UUID        REFERENCES site_drawings(id) ON DELETE CASCADE,
  revision_id   UUID        REFERENCES site_drawing_revisions(id) ON DELETE SET NULL,
  cycle_id      UUID        REFERENCES drawing_review_cycles(id) ON DELETE SET NULL,
  comment_id    UUID        REFERENCES drawing_comments(id) ON DELETE SET NULL,
  applicability_id UUID     REFERENCES drawing_comment_applicability(id) ON DELETE SET NULL,
  actor_id      UUID        REFERENCES users(id) ON DELETE SET NULL,
  action        VARCHAR(60) NOT NULL,
  from_status   VARCHAR(30),
  to_status     VARCHAR(30),
  detail        JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_drawing_review_events_drawing ON drawing_review_events (drawing_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drawing_review_events_cycle ON drawing_review_events (cycle_id, created_at);

CREATE TABLE IF NOT EXISTS edar_backfill_runs (
  id            BIGSERIAL   PRIMARY KEY,
  ran_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  report        JSONB       NOT NULL
);

-- ── Row-level security, like every tenant table ─────────────────────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['edar_project_settings', 'edar_counters', 'drawing_review_cycles', 'drawing_comments',
    'drawing_comment_applicability', 'drawing_review_evidence', 'drawing_release_records', 'drawing_review_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (
      CASE WHEN current_setting('app.current_company_id', true) = '' THEN false
      ELSE company_id = current_setting('app.current_company_id', true)::UUID END)$p$, t);
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format($p$CREATE POLICY system_bypass ON %I USING (current_setting('app.system_bypass', true) = 'true')$p$, t);
  END LOOP;
END $$;
-- The backfill report spans every company (project names and counts): system context only, never a tenant.
ALTER TABLE edar_backfill_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE edar_backfill_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS system_bypass ON edar_backfill_runs;
CREATE POLICY system_bypass ON edar_backfill_runs USING (current_setting('app.system_bypass', true) = 'true');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON edar_project_settings, edar_counters, drawing_review_cycles, drawing_comments,
      drawing_comment_applicability, drawing_review_evidence, drawing_release_records, drawing_review_events TO app_user;
    GRANT USAGE, SELECT ON SEQUENCE drawing_review_events_id_seq TO app_user;
    GRANT SELECT, INSERT ON edar_backfill_runs TO app_user;
    GRANT USAGE, SELECT ON SEQUENCE edar_backfill_runs_id_seq TO app_user;
  END IF;
END $$;

-- ── Functions ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION edar_is_consultant_approved(s site_drawing_workflow_status_enum) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$ SELECT s IN ('APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION') $$;

-- Next per-project reference number for 'comment' or 'release'.
CREATE OR REPLACE FUNCTION edar_next_ref(p_company UUID, p_project UUID, p_kind TEXT) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE v INTEGER;
BEGIN
  INSERT INTO edar_counters (company_id, project_id, kind, last_value) VALUES (p_company, p_project, p_kind, 1)
  ON CONFLICT (project_id, kind) DO UPDATE SET last_value = edar_counters.last_value + 1
  RETURNING last_value INTO v;
  RETURN v;
END $$;

-- Opens a review cycle for a current Site Drawing revision (no-op for other categories, superseded revisions, or a
-- revision that already has an open cycle). Status: Pending Engineering Review, or Review Required when the drawing
-- held a release on an earlier revision; On Hold when the consultant has not approved (A/B) this revision.
CREATE OR REPLACE FUNCTION edar_open_cycle(p_revision UUID, p_origin TEXT) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE
  r RECORD; v_status TEXT; v_had_release BOOLEAN; v_cycle UUID; v_reviewer UUID; v_approved BOOLEAN;
BEGIN
  SELECT rv.id, rv.company_id, rv.project_id, rv.drawing_id, rv.workflow_status, rv.is_superseded, d.document_category
    INTO r FROM site_drawing_revisions rv JOIN site_drawings d ON d.id = rv.drawing_id WHERE rv.id = p_revision;
  IF NOT FOUND OR r.document_category <> 'SITE_DRAWING' OR r.is_superseded THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM drawing_review_cycles WHERE revision_id = p_revision AND closed_at IS NULL) THEN RETURN NULL; END IF;
  -- A revision with an active M4 release is never put back into review implicitly (only an explicit withdrawal does that).
  IF EXISTS (SELECT 1 FROM drawing_release_records WHERE revision_id = p_revision AND invalidated_at IS NULL) THEN RETURN NULL; END IF;
  v_approved := edar_is_consultant_approved(r.workflow_status);
  v_had_release := EXISTS (SELECT 1 FROM drawing_release_records WHERE drawing_id = r.drawing_id AND revision_id <> p_revision);
  v_status := CASE WHEN NOT v_approved THEN 'ON_HOLD' WHEN v_had_release THEN 'REVIEW_REQUIRED' ELSE 'PENDING_REVIEW' END;
  SELECT default_reviewer_id INTO v_reviewer FROM edar_project_settings WHERE project_id = r.project_id;
  INSERT INTO drawing_review_cycles (company_id, project_id, drawing_id, revision_id, status, origin, hold_kind, hold_reason,
    consultant_status, responsible_reviewer_id)
  VALUES (r.company_id, r.project_id, r.drawing_id, p_revision, v_status, p_origin,
    CASE WHEN v_approved THEN NULL ELSE 'consultant' END,
    CASE WHEN v_approved THEN NULL ELSE 'Awaiting consultant approval (Code A or B).' END,
    r.workflow_status, v_reviewer)
  RETURNING id INTO v_cycle;
  UPDATE site_drawing_revisions SET m4_release_status = v_status WHERE id = p_revision;
  INSERT INTO drawing_review_events (company_id, project_id, drawing_id, revision_id, cycle_id, action, to_status, detail)
  VALUES (r.company_id, r.project_id, r.drawing_id, p_revision, v_cycle, 'cycle.opened', v_status, jsonb_build_object('origin', p_origin));
  RETURN v_cycle;
END $$;

-- A revision that stops being the current one: its open cycle closes, its active release is invalidated, its open
-- comment actions are marked superseded, and its release status becomes NULL (history). Never touches other drawings.
CREATE OR REPLACE FUNCTION edar_retire_revision(p_revision UUID, p_reason TEXT, p_by_revision UUID) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  SELECT id, company_id, project_id, drawing_id, m4_release_status INTO r FROM site_drawing_revisions WHERE id = p_revision;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE drawing_release_records SET invalidated_at = now(), invalidated_reason = p_reason, invalidated_by_revision_id = p_by_revision
    WHERE revision_id = p_revision AND invalidated_at IS NULL;
  UPDATE drawing_comment_applicability SET status = 'SUPERSEDED', updated_at = now()
    WHERE revision_id = p_revision AND status IN ('OPEN', 'ASSIGNED', 'PENDING_VERIFICATION');
  UPDATE drawing_review_cycles SET closed_at = now(), closed_reason = 'superseded', updated_at = now()
    WHERE revision_id = p_revision AND closed_at IS NULL;
  IF r.m4_release_status IS NOT NULL THEN
    UPDATE site_drawing_revisions SET m4_release_status = NULL WHERE id = p_revision;
    INSERT INTO drawing_review_events (company_id, project_id, drawing_id, revision_id, action, from_status, detail)
    VALUES (r.company_id, r.project_id, r.drawing_id, p_revision, 'revision.retired', r.m4_release_status,
      jsonb_build_object('reason', p_reason, 'byRevisionId', p_by_revision));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION edar_on_current_revision() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.current_revision_id IS NOT NULL THEN
    PERFORM edar_retire_revision(OLD.current_revision_id, 'A new revision was received; the earlier release no longer applies.', NEW.current_revision_id);
  END IF;
  IF NEW.current_revision_id IS NOT NULL AND NEW.document_category = 'SITE_DRAWING' THEN
    PERFORM edar_open_cycle(NEW.current_revision_id, CASE WHEN OLD.current_revision_id IS NULL THEN 'upload' ELSE 'new_revision' END);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS edar_current_revision_changed ON site_drawings;
CREATE TRIGGER edar_current_revision_changed AFTER UPDATE OF current_revision_id ON site_drawings
  FOR EACH ROW WHEN (NEW.current_revision_id IS DISTINCT FROM OLD.current_revision_id)
  EXECUTE FUNCTION edar_on_current_revision();

CREATE OR REPLACE FUNCTION edar_on_superseded() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE v_by UUID;
BEGIN
  SELECT id INTO v_by FROM site_drawing_revisions WHERE supersedes_revision_id = NEW.id ORDER BY created_at DESC LIMIT 1;
  PERFORM edar_retire_revision(NEW.id,
    CASE WHEN v_by IS NULL THEN 'The revision was superseded.' ELSE 'A new revision was received; the earlier release no longer applies.' END, v_by);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS edar_revision_superseded ON site_drawing_revisions;
CREATE TRIGGER edar_revision_superseded AFTER UPDATE OF is_superseded ON site_drawing_revisions
  FOR EACH ROW WHEN (NEW.is_superseded AND NOT OLD.is_superseded)
  EXECUTE FUNCTION edar_on_superseded();

-- The consultant's status changed on a revision under EDAR. A release never survives it (a new consultant decision
-- needs a new engineering look); a revision the consultant no longer approves goes On Hold; one placed on hold only
-- because the consultant had not approved it moves back into review once the consultant approves it.
CREATE OR REPLACE FUNCTION edar_on_consultant_status() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE c RECORD; v_status TEXT; v_released BOOLEAN; v_had_release BOOLEAN;
BEGIN
  IF NEW.m4_release_status IS NULL OR NEW.is_superseded THEN RETURN NULL; END IF;
  SELECT * INTO c FROM drawing_review_cycles WHERE revision_id = NEW.id AND closed_at IS NULL;
  v_released := NEW.m4_release_status = 'RELEASED';
  IF v_released THEN
    UPDATE drawing_release_records SET invalidated_at = now(),
      invalidated_reason = format('Consultant status changed from %s to %s.', OLD.workflow_status, NEW.workflow_status)
      WHERE revision_id = NEW.id AND invalidated_at IS NULL;
  END IF;
  -- Review Required means a NEW revision of a drawing that was released before; a change on the same revision is a plain review.
  v_had_release := EXISTS (SELECT 1 FROM drawing_release_records WHERE drawing_id = NEW.drawing_id AND revision_id <> NEW.id);
  IF NOT edar_is_consultant_approved(NEW.workflow_status) THEN
    v_status := 'ON_HOLD';
  ELSIF v_released OR (c.id IS NOT NULL AND c.status = 'ON_HOLD' AND c.hold_kind = 'consultant') THEN
    v_status := CASE WHEN v_had_release THEN 'REVIEW_REQUIRED' ELSE 'PENDING_REVIEW' END;
  ELSE
    v_status := NEW.m4_release_status; -- approved -> approved while not released: the review simply goes on
  END IF;

  IF c.id IS NULL THEN
    -- A released revision has a closed cycle: reopen a fresh one for the new review.
    PERFORM edar_open_cycle(NEW.id, 'reopened');
    SELECT * INTO c FROM drawing_review_cycles WHERE revision_id = NEW.id AND closed_at IS NULL;
    IF c.id IS NULL THEN RETURN NULL; END IF;
  END IF;
  UPDATE drawing_review_cycles SET status = v_status, consultant_status = NEW.workflow_status,
    hold_kind = CASE WHEN v_status = 'ON_HOLD' THEN 'consultant' ELSE NULL END,
    hold_reason = CASE WHEN v_status = 'ON_HOLD' THEN format('Consultant status is %s: awaiting consultant approval (Code A or B).', NEW.workflow_status) ELSE NULL END,
    updated_at = now()
    WHERE id = c.id;
  UPDATE site_drawing_revisions SET m4_release_status = v_status WHERE id = NEW.id;
  INSERT INTO drawing_review_events (company_id, project_id, drawing_id, revision_id, cycle_id, action, from_status, to_status, detail)
  VALUES (NEW.company_id, NEW.project_id, NEW.drawing_id, NEW.id, c.id, 'consultant_status.changed', NEW.m4_release_status, v_status,
    jsonb_build_object('from', OLD.workflow_status, 'to', NEW.workflow_status, 'releaseInvalidated', v_released));
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS edar_consultant_status_changed ON site_drawing_revisions;
CREATE TRIGGER edar_consultant_status_changed AFTER UPDATE OF workflow_status ON site_drawing_revisions
  FOR EACH ROW WHEN (NEW.workflow_status IS DISTINCT FROM OLD.workflow_status)
  EXECUTE FUNCTION edar_on_consultant_status();

-- RELEASED can only be written when an active release record for that very revision exists, the revision is
-- current, and the consultant approved it. Nothing else can make a drawing downloadable for construction.
CREATE OR REPLACE FUNCTION edar_guard_release_status() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.m4_release_status = 'RELEASED' AND OLD.m4_release_status IS DISTINCT FROM 'RELEASED' THEN
    IF NEW.is_superseded OR NOT edar_is_consultant_approved(NEW.workflow_status)
       OR NOT EXISTS (SELECT 1 FROM drawing_release_records WHERE revision_id = NEW.id AND invalidated_at IS NULL) THEN
      RAISE EXCEPTION 'EDAR: revision % cannot be marked released without an active M4 Engineering release record', NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS edar_release_status_guard ON site_drawing_revisions;
CREATE TRIGGER edar_release_status_guard BEFORE UPDATE OF m4_release_status ON site_drawing_revisions
  FOR EACH ROW EXECUTE FUNCTION edar_guard_release_status();

-- Release records are immutable: only the invalidation fields may be filled, once. Deleting is refused while the
-- revision still exists (a whole drawing deleted by its permitted users takes its records with it).
CREATE OR REPLACE FUNCTION edar_release_record_immutable() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM site_drawing_revisions WHERE id = OLD.revision_id) THEN
      RAISE EXCEPTION 'EDAR: release records cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.invalidated_at IS NOT NULL
     OR (to_jsonb(NEW) - 'invalidated_at' - 'invalidated_reason' - 'invalidated_by_revision_id')
        IS DISTINCT FROM (to_jsonb(OLD) - 'invalidated_at' - 'invalidated_reason' - 'invalidated_by_revision_id') THEN
    -- invalidated_by_revision_id may still be cleared by ON DELETE SET NULL when that revision is deleted.
    IF NOT (OLD.invalidated_at IS NOT NULL AND NEW.invalidated_by_revision_id IS NULL
            AND (to_jsonb(NEW) - 'invalidated_by_revision_id') = (to_jsonb(OLD) - 'invalidated_by_revision_id')) THEN
      RAISE EXCEPTION 'EDAR: release records are immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS edar_release_record_immutable ON drawing_release_records;
CREATE TRIGGER edar_release_record_immutable BEFORE UPDATE OR DELETE ON drawing_release_records
  FOR EACH ROW EXECUTE FUNCTION edar_release_record_immutable();

-- ── Backfill of every existing drawing (idempotent) ─────────────────────────
CREATE OR REPLACE FUNCTION edar_backfill() RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
  rec RECORD; v_cycle UUID; v_report JSONB;
BEGIN
  FOR rec IN
    SELECT r.id FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id
    WHERE d.document_category = 'SITE_DRAWING' AND NOT r.is_superseded
      AND r.m4_release_status IS NULL -- only drawings that never had a release state: re-running changes nothing
      AND NOT EXISTS (SELECT 1 FROM drawing_review_cycles c WHERE c.revision_id = r.id AND c.closed_at IS NULL)
  LOOP
    v_cycle := edar_open_cycle(rec.id, 'backfill');
  END LOOP;

  SELECT jsonb_build_object(
    'projects', coalesce(jsonb_agg(p ORDER BY p->>'projectName'), '[]'::jsonb),
    'totalCurrentSiteDrawings', coalesce(sum((p->>'currentSiteDrawings')::int), 0),
    'pendingEngineeringReview', coalesce(sum((p->>'pendingEngineeringReview')::int), 0),
    'onHoldAwaitingConsultant', coalesce(sum((p->>'onHoldAwaitingConsultant')::int), 0),
    'released', coalesce(sum((p->>'released')::int), 0),
    'withoutReleaseStatus', coalesce(sum((p->>'withoutReleaseStatus')::int), 0),
    'historicReleasesRetained', 0)
  INTO v_report
  FROM (
    SELECT jsonb_build_object(
      'projectId', pr.id, 'projectName', pr.name,
      'currentSiteDrawings', count(*),
      'pendingEngineeringReview', count(*) FILTER (WHERE r.m4_release_status IN ('PENDING_REVIEW', 'REVIEW_REQUIRED')),
      'onHoldAwaitingConsultant', count(*) FILTER (WHERE r.m4_release_status = 'ON_HOLD'),
      'released', count(*) FILTER (WHERE r.m4_release_status = 'RELEASED'),
      'withoutReleaseStatus', count(*) FILTER (WHERE r.m4_release_status IS NULL)) AS p
    FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id JOIN projects pr ON pr.id = d.project_id
    WHERE d.document_category = 'SITE_DRAWING' AND NOT r.is_superseded
    GROUP BY pr.id, pr.name
  ) s;
  INSERT INTO edar_backfill_runs (report) VALUES (v_report);
  RETURN v_report;
END $$;

DO $$
DECLARE v JSONB;
BEGIN
  PERFORM set_config('app.system_bypass', 'true', true);
  v := edar_backfill();
  RAISE NOTICE 'EDAR backfill: %', v::text;
END $$;

COMMIT;
