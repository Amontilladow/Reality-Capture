-- ══════════════════════════════════════════════════════════════════════════
-- STAGING ONLY. Synthetic test data for the M4OS staging database (m4os-staging-db).
-- Every name starts with "SYN" or "SYNTHETIC". Nothing here is copied from production.
-- Idempotent: does nothing if the synthetic pilot company already exists.
-- Runs as the database owner. Tables use FORCED row-level security, so this session sets the app's own
-- system-bypass flag (a session setting, not a role) the same way the application's migrations do.
-- ══════════════════════════════════════════════════════════════════════════
SELECT set_config('app.system_bypass', 'true', false);

DO $syn$
DECLARE
  pilot UUID; other UUID; u_pilot UUID; u_other UUID;
  proj UUID; projs UUID[] := '{}'; pidx INT; n INT;
  disc TEXT[] := ARRAY['ARCH','STR','MEP','CIVIL'];
  stat site_drawing_workflow_status_enum[] := ARRAY['UNDER_REVIEW','APPROVED','APPROVED_FOR_CONSTRUCTION','APPROVED_WITH_COMMENTS',
    'REJECTED','REVISE_RESUBMIT','UNDER_REVIEW','APPROVED','APPROVED_WITH_COMMENTS','SUPERSEDED','WITHDRAWN','UNKNOWN']::site_drawing_workflow_status_enum[];
  d UUID; r_old UUID; r UUID; cyc UUID; st site_drawing_workflow_status_enum; rel BOOLEAN;
  rstat TEXT[] := ARRAY['draft','open','submitted','under_review','awaiting_clarification','responded','answered','closed','rejected','cancelled','void'];
  rprio TEXT[] := ARRAY['low','medium','high','critical'];
  rdisc rfi_discipline_enum[] := ARRAY['civil','structural','architectural','mechanical','electrical','plumbing','hvac','general']::rfi_discipline_enum[];
  istat issue_status_enum[] := ARRAY['open','assigned','in_progress','resolved','under_review','closed','void','waiting_for_information','reopened','pending_verification']::issue_status_enum[];
  iprio issue_priority_enum[] := ARRAY['critical','high','medium','low']::issue_priority_enum[];
  idisc issue_discipline_enum[] := ARRAY['MEP','ARC','STR','CIV','ELE','INFRA']::issue_discipline_enum[];
  bstat site_drawing_import_batch_status_enum[] := ARRAY['COMPLETED','COMPLETED','COMPLETED','PARTIAL','COMPLETED','FAILED','COMPLETED','COMPLETED','PARTIAL','COMPLETED','FAILED','PROCESSING','PENDING','COMPLETED']::site_drawing_import_batch_status_enum[];
BEGIN
  IF EXISTS (SELECT 1 FROM companies WHERE slug = 'syn-m4-pilot') THEN
    RAISE NOTICE 'synthetic data already present: skipped'; RETURN;
  END IF;

  INSERT INTO companies (name, slug) VALUES ('SYNTHETIC M4 Pilot Company', 'syn-m4-pilot') RETURNING id INTO pilot;
  INSERT INTO companies (name, slug) VALUES ('SYNTHETIC Other Company (isolation test)', 'syn-other-co') RETURNING id INTO other;
  -- Synthetic users: reserved .invalid addresses, a hash that is not a valid password hash (nobody can log in).
  INSERT INTO users (company_id, email, first_name, last_name, password_hash)
    VALUES (pilot, 'syn.engineer@pilot.invalid', 'SYN Pilot', 'Engineer', 'SYNTHETIC-NO-LOGIN') RETURNING id INTO u_pilot;
  INSERT INTO users (company_id, email, first_name, last_name, password_hash)
    VALUES (other, 'syn.engineer@other.invalid', 'SYN Other', 'Engineer', 'SYNTHETIC-NO-LOGIN') RETURNING id INTO u_other;

  -- Projects: three for the pilot company, one for the other company.
  FOR pidx IN 1..3 LOOP
    INSERT INTO projects (company_id, name, code, status, created_by)
      VALUES (pilot, (ARRAY['SYN Tower A','SYN Villa Cluster B','SYN Infrastructure C'])[pidx], 'SYN-P' || pidx, 'active', u_pilot)
      RETURNING id INTO proj;
    projs := projs || proj;
  END LOOP;
  INSERT INTO projects (company_id, name, code, status, created_by)
    VALUES (other, 'SYN OTHER-CO Project Z', 'SYN-OTHER', 'active', u_other) RETURNING id INTO proj;

  -- Drawings: 12 per pilot project, one of each consultant status; two drawings per project also have an older, superseded revision.
  FOR pidx IN 1..3 LOOP
    FOR n IN 1..12 LOOP
      st := stat[n];
      INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, discipline, source_file_id)
        VALUES (pilot, projs[pidx], format('SYN-P%s-%s-%s', pidx, disc[(n % 4) + 1], lpad(n::text, 3, '0')),
                format('SYNTHETIC drawing %s of project %s', n, pidx), disc[(n % 4) + 1], 'SYN-FILE-' || gen_random_uuid())
        RETURNING id INTO d;
      IF n IN (2, 5) THEN
        INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status, is_superseded)
          VALUES (pilot, projs[pidx], d, 'A', 'APPROVED', true) RETURNING id INTO r_old;
      END IF;
      INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status, is_superseded)
        VALUES (pilot, projs[pidx], d, CASE WHEN n IN (2, 5) THEN 'B' ELSE 'A' END, st, st = 'SUPERSEDED') RETURNING id INTO r;
      UPDATE site_drawings SET current_revision_id = r, current_workflow_status = st, current_is_superseded = (st = 'SUPERSEDED') WHERE id = d;

      -- Engineering release: only some consultant-approved drawings are released by M4 (project 1: two, project 2: one, project 3: none).
      rel := (pidx = 1 AND n IN (3, 8)) OR (pidx = 2 AND n = 3);
      IF rel THEN
        SELECT id INTO cyc FROM drawing_review_cycles WHERE revision_id = r AND closed_at IS NULL;
        INSERT INTO drawing_release_records (company_id, project_id, drawing_id, revision_id, cycle_id, release_ref, drawing_number,
            revision_number, consultant_status, reviewer_name, authorized_role, release_mode, released_at)
          SELECT pilot, projs[pidx], d, r, cyc, format('SYN-REL-%s-%s', pidx, n), drawing_number, 'A', st, 'SYN Pilot Engineer', 'technical_manager', 'direct', now() - (n || ' days')::interval
          FROM site_drawings WHERE id = d;
        UPDATE site_drawing_revisions SET m4_release_status = 'RELEASED' WHERE id = r;
        UPDATE drawing_review_cycles SET status = 'RELEASED', closed_at = now(), closed_reason = 'released' WHERE id = cyc;
      END IF;
    END LOOP;
  END LOOP;
  -- The other company's drawings (must never appear in any BI view).
  FOR n IN 1..5 LOOP
    st := stat[n];
    INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, discipline, source_file_id)
      VALUES (other, proj, 'SYN-OTHER-' || n, 'SYNTHETIC OTHER-CO drawing ' || n, 'ARCH', 'SYN-FILE-' || gen_random_uuid()) RETURNING id INTO d;
    INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status)
      VALUES (other, proj, d, 'A', st) RETURNING id INTO r;
    UPDATE site_drawings SET current_revision_id = r, current_workflow_status = st WHERE id = d;
  END LOOP;

  -- Import batches: 14 for the pilot company (spread over 14 days), 3 for the other company.
  FOR n IN 1..14 LOOP
    INSERT INTO site_drawing_import_batches (company_id, project_id, original_filename, storage_key, status, file_count, created_count,
        revision_count, skipped_count, error_count, error_message, uploaded_by, started_at, finished_at, created_at)
      VALUES (pilot, projs[(n % 3) + 1], format('SYN-package-%s.zip', n), 'syn/batch/' || n, bstat[n],
        10 + n, CASE bstat[n] WHEN 'FAILED' THEN 0 ELSE 5 + (n % 4) END, CASE bstat[n] WHEN 'FAILED' THEN 0 ELSE 3 END,
        n % 3, CASE bstat[n] WHEN 'FAILED' THEN 10 + n WHEN 'PARTIAL' THEN 2 ELSE 0 END,
        CASE bstat[n] WHEN 'FAILED' THEN 'SYNTHETIC failure' END, u_pilot,
        now() - (n || ' days')::interval, CASE WHEN bstat[n] IN ('PENDING','PROCESSING') THEN NULL ELSE now() - (n || ' days')::interval + interval '3 minutes' END,
        now() - (n || ' days')::interval);
  END LOOP;
  FOR n IN 1..3 LOOP
    INSERT INTO site_drawing_import_batches (company_id, project_id, original_filename, storage_key, status, file_count, created_count, uploaded_by, finished_at)
      VALUES (other, proj, 'SYN-OTHER-package-' || n || '.zip', 'syn/other/' || n, 'COMPLETED', 99, 99, u_other, now());
  END LOOP;

  -- RFIs: 22 for the pilot company (every lifecycle status twice), 4 for the other company.
  FOR n IN 1..22 LOOP
    INSERT INTO rfis (company_id, project_id, rfi_number, subject, question, status, priority, discipline, assigned_to, due_date, created_by, created_at)
      VALUES (pilot, projs[(n % 3) + 1], 'SYN-RFI-' || lpad(n::text, 3, '0'), 'SYNTHETIC RFI ' || n, 'Synthetic RFI question ' || n,
        rstat[((n - 1) % 11) + 1], rprio[(n % 4) + 1], rdisc[(n % 8) + 1], CASE WHEN n % 2 = 0 THEN u_pilot END,
        now() + ((n - 11) || ' days')::interval, u_pilot, now() - ((n * 3) || ' days')::interval);
  END LOOP;
  FOR n IN 1..4 LOOP
    INSERT INTO rfis (company_id, project_id, rfi_number, subject, question, status, priority, due_date, created_by)
      VALUES (other, proj, 'SYN-OTHER-RFI-' || n, 'SYNTHETIC OTHER-CO RFI ' || n, 'Synthetic', 'open', 'critical', now() - interval '5 days', u_other);
  END LOOP;

  -- Issues: 30 for the pilot company (every status three times), 6 for the other company.
  FOR n IN 1..30 LOOP
    INSERT INTO issues (company_id, project_id, issue_type, issue_number, title, priority, discipline, status, assigned_to,
        responsible_company, deadline, created_by, created_at)
      VALUES (pilot, projs[(n % 3) + 1], 'defect', 'SYN-ISS-' || lpad(n::text, 3, '0'), 'SYNTHETIC issue ' || n,
        iprio[(n % 4) + 1], idisc[(n % 6) + 1], istat[((n - 1) % 10) + 1], CASE WHEN n % 3 = 0 THEN u_pilot END, 'SYN Subcontractor ' || ((n % 3) + 1),
        CASE WHEN n % 5 = 0 THEN date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + ((n - 15) || ' days')::interval
             ELSE now() + ((n - 15) || ' days')::interval END,
        u_pilot, now() - ((n * 2) || ' days')::interval);
  END LOOP;
  FOR n IN 1..6 LOOP
    INSERT INTO issues (company_id, project_id, issue_type, title, priority, discipline, status, deadline, created_by)
      VALUES (other, proj, 'defect', 'SYNTHETIC OTHER-CO issue ' || n, 'critical', 'MEP', 'open', now() - interval '3 days', u_other);
  END LOOP;
END
$syn$;
