BEGIN;

-- ══════════════════════════════════════════════════════════════════════════
-- Migration 129: M4OS Automated AutoCAD Agent (CAD Agent).
--
-- An approved company workstation runs the M4OS CAD Agent in the signed-in
-- employee's session. It pulls jobs over HTTPS (no inbound ports), converts a
-- prepared DXF to an AutoCAD 2018 (AC1032) DWG with AutoCAD Core Console and
-- runs the official ADM/DRM QC tool on it. The original .err report is kept
-- byte for byte; M4OS parses a copy for display.
--
-- Deliberately NOT the workforce `devices` table: that one belongs to the
-- Workforce Intelligence agent (activity monitoring). A CAD agent reports only
-- what scheduling needs: AutoCAD availability, CPU load, free memory, agent
-- version and job status. It never reports screenshots, window titles,
-- application usage or keyboard/mouse activity, and this schema has no column
-- that could hold them.
--
-- Queue: PostgreSQL rows with leases, claimed with SELECT ... FOR UPDATE SKIP
-- LOCKED inside cad_claim_job(). A job whose lease runs out (workstation off,
-- network lost, agent or AutoCAD crashed) goes back to WAITING by
-- cad_sweep_leases() until max_attempts, then FAILED. Nothing disappears.
--
-- Additive only: four new tables, three enums, three functions. Nothing
-- existing is touched; gis_prep_jobs is only referenced.
-- ══════════════════════════════════════════════════════════════════════════

DO $$ BEGIN
  CREATE TYPE cad_job_status_enum AS ENUM (
    'WAITING',      -- waiting for a CAD workstation
    'CLAIMED',      -- an agent holds the lease, work not started yet
    'CONVERTING',   -- Core Console: DXF -> DWG 2018 (AC1032)
    'RUNNING_QC',   -- official ADM/DRM QC tool running
    'UPLOADING',    -- agent uploading DWG, .err, logs
    'COMPLETED',    -- official QC ran and its report shows zero errors
    'REVIEW_REQUIRED', -- official QC ran and reported errors, or its report could not be read
    'FAILED',       -- the run could not complete after max_attempts
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cad_agent_availability_enum AS ENUM (
    'AVAILABLE', 'BUSY', 'UNAVAILABLE', 'UNHEALTHY'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Single-use enrollment codes. Only the SHA-256 of the code is stored.
CREATE TABLE IF NOT EXISTS cad_agent_enrollment_codes (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code_hash        CHAR(64)     NOT NULL UNIQUE,
  label            VARCHAR(200),
  created_by       UUID         NOT NULL REFERENCES users(id),
  expires_at       TIMESTAMPTZ  NOT NULL,
  used_at          TIMESTAMPTZ,
  used_by_agent_id UUID,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cad_agents (
  id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name                VARCHAR(255) NOT NULL,           -- workstation name, as the agent reports it
  -- SHA-256 of the device secret the agent keeps under Windows DPAPI. The secret itself is never stored.
  token_hash          CHAR(64)     NOT NULL UNIQUE,
  agent_version       VARCHAR(50),
  os_version          VARCHAR(100),
  autocad_product     VARCHAR(100),
  autocad_version     VARCHAR(50),                     -- e.g. "2025" or "R25.0"
  accoreconsole_path  VARCHAR(500),
  accoreconsole_found BOOLEAN      NOT NULL DEFAULT false,
  qc_tool_sha256      CHAR(64),                        -- SHA-256 of the FAS file the agent will load
  health              JSONB        NOT NULL DEFAULT '{}'::jsonb,
  availability        cad_agent_availability_enum NOT NULL DEFAULT 'UNAVAILABLE',
  availability_reason VARCHAR(50),                     -- coarse code only (e.g. OUTSIDE_HOURS, LOW_MEMORY)
  cpu_load_pct        SMALLINT,
  memory_available_mb INTEGER,
  last_heartbeat_at   TIMESTAMPTZ,
  current_job_id      UUID,
  -- Scheduling policy pushed to the agent on heartbeat (working hours, idle minutes, memory floor).
  policy              JSONB        NOT NULL DEFAULT '{}'::jsonb,
  enabled             BOOLEAN      NOT NULL DEFAULT true,
  revoked_at          TIMESTAMPTZ,
  revoked_by          UUID REFERENCES users(id),
  revoked_reason      VARCHAR(500),
  enrolled_by         UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cad_agents_company ON cad_agents(company_id);

CREATE TABLE IF NOT EXISTS cad_jobs (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          UUID          NOT NULL REFERENCES companies(id),
  project_id          UUID          NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- The GIS preparation run whose prepared DXF this job processes. Kept nullable so deleting a GIS job
  -- never fails because of its CAD history.
  gis_prep_job_id     UUID          REFERENCES gis_prep_jobs(id) ON DELETE SET NULL,
  source_output_path  VARCHAR(500)  NOT NULL,          -- path inside the GIS job package, e.g. output/X.dxf
  source_filename     VARCHAR(500)  NOT NULL,
  source_storage_key  VARCHAR(1000) NOT NULL,
  source_sha256       CHAR(64),
  status              cad_job_status_enum NOT NULL DEFAULT 'WAITING',
  priority            SMALLINT      NOT NULL DEFAULT 0,
  attempt             SMALLINT      NOT NULL DEFAULT 0,
  max_attempts        SMALLINT      NOT NULL DEFAULT 3,
  timeout_seconds     INTEGER       NOT NULL DEFAULT 1800,
  next_attempt_at     TIMESTAMPTZ,
  agent_id            UUID          REFERENCES cad_agents(id) ON DELETE SET NULL,
  -- Lease: the agent proves ownership with lease_token on every write; an expired lease is swept back to WAITING.
  lease_token         UUID,
  lease_expires_at    TIMESTAMPTZ,
  claimed_at          TIMESTAMPTZ,
  started_at          TIMESTAMPTZ,
  finished_at         TIMESTAMPTZ,
  outputs             JSONB         NOT NULL DEFAULT '[]'::jsonb,   -- [{kind, name, storageKey, sha256, sizeBytes}]
  package_storage_key VARCHAR(1000),
  dwg_version         VARCHAR(10),                      -- header read from the uploaded DWG, e.g. AC1032
  autocad_version     VARCHAR(50),
  qc_tool_sha256      CHAR(64),
  qc_error_count      INTEGER,
  qc_warning_count    INTEGER,
  qc_rows             JSONB,                             -- parsed rows of the official .err (display copy)
  qc_report_parsed    BOOLEAN,
  execution           JSONB,                             -- exit codes, durations, console summaries
  error_message       TEXT,
  created_by          UUID          REFERENCES users(id),
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cad_jobs_queue ON cad_jobs(company_id, priority DESC, created_at) WHERE status = 'WAITING';
CREATE INDEX IF NOT EXISTS idx_cad_jobs_gis ON cad_jobs(gis_prep_job_id);
CREATE INDEX IF NOT EXISTS idx_cad_jobs_project ON cad_jobs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cad_jobs_lease ON cad_jobs(lease_expires_at) WHERE status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING');
-- One active job per workstation (initial scheduling policy), enforced by the database, not only by the agent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cad_jobs_one_active_per_agent ON cad_jobs(agent_id)
  WHERE status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING');
-- Idempotent creation: one live job per prepared output of a GIS run.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cad_jobs_live_per_output ON cad_jobs(gis_prep_job_id, source_output_path)
  WHERE status IN ('WAITING', 'CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING');

-- Append-only audit trail of every important transition.
CREATE TABLE IF NOT EXISTS cad_job_events (
  id          BIGSERIAL    PRIMARY KEY,
  company_id  UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_id      UUID         REFERENCES cad_jobs(id) ON DELETE CASCADE,
  agent_id    UUID         REFERENCES cad_agents(id) ON DELETE SET NULL,
  actor_id    UUID         REFERENCES users(id),
  event_type  VARCHAR(50)  NOT NULL,
  from_status cad_job_status_enum,
  to_status   cad_job_status_enum,
  attempt     SMALLINT,
  detail      JSONB        NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cad_job_events_job ON cad_job_events(job_id, id);
CREATE INDEX IF NOT EXISTS idx_cad_job_events_agent ON cad_job_events(agent_id, id) WHERE agent_id IS NOT NULL;

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY['cad_agent_enrollment_codes', 'cad_agents', 'cad_jobs', 'cad_job_events'];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = current_setting(''app.current_company_id'', true)::UUID)',
      t
    );
    EXECUTE format('DROP POLICY IF EXISTS system_bypass ON %I', t);
    EXECUTE format(
      'CREATE POLICY system_bypass ON %I USING (current_setting(''app.system_bypass'', true) = ''true'')',
      t
    );
  END LOOP;
END $$;

-- ── cad_claim_job ──────────────────────────────────────────────────────────
-- Gives the agent at most one WAITING job of its own company, oldest first within priority.
-- FOR UPDATE SKIP LOCKED: two agents claiming at the same moment never receive the same row.
-- A busy (not idle) workstation only receives jobs that have already waited p_prefer_idle_grace_s,
-- so idle workstations are preferred when several are online.
CREATE OR REPLACE FUNCTION cad_claim_job(p_agent_id UUID, p_idle BOOLEAN, p_lease_seconds INTEGER, p_prefer_idle_grace_s INTEGER)
RETURNS SETOF cad_jobs
LANGUAGE plpgsql AS $$
DECLARE
  v_agent cad_agents%ROWTYPE;
  v_job cad_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_agent FROM cad_agents WHERE id = p_agent_id;
  IF NOT FOUND OR v_agent.revoked_at IS NOT NULL OR NOT v_agent.enabled THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM cad_jobs WHERE agent_id = p_agent_id AND status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')) THEN
    RETURN;   -- one active job per workstation
  END IF;

  SELECT * INTO v_job FROM cad_jobs
   WHERE company_id = v_agent.company_id
     AND status = 'WAITING'
     AND (next_attempt_at IS NULL OR next_attempt_at <= now())
     AND (p_idle OR created_at <= now() - make_interval(secs => GREATEST(p_prefer_idle_grace_s, 0)))
   ORDER BY priority DESC, created_at
   FOR UPDATE SKIP LOCKED
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE cad_jobs SET
    status = 'CLAIMED', agent_id = p_agent_id, attempt = attempt + 1, lease_token = gen_random_uuid(),
    lease_expires_at = now() + make_interval(secs => p_lease_seconds), claimed_at = now(), started_at = NULL,
    error_message = NULL, updated_at = now()
  WHERE id = v_job.id
  RETURNING * INTO v_job;

  UPDATE cad_agents SET current_job_id = v_job.id, availability = 'BUSY' WHERE id = p_agent_id;

  INSERT INTO cad_job_events (company_id, job_id, agent_id, event_type, from_status, to_status, attempt, detail)
  VALUES (v_job.company_id, v_job.id, p_agent_id, 'CLAIMED', 'WAITING', 'CLAIMED', v_job.attempt,
          jsonb_build_object('lease_expires_at', v_job.lease_expires_at, 'idle', p_idle));

  RETURN NEXT v_job;
END $$;

-- ── cad_transition ─────────────────────────────────────────────────────────
-- Moves a job forward one step for the agent that holds the lease, and renews the lease.
-- p_to_status NULL = lease renewal only. Raises CAD_LEASE_LOST when the token no longer matches
-- (the lease expired and the job was swept or re-claimed): the caller must stop working on it.
CREATE OR REPLACE FUNCTION cad_transition(p_job_id UUID, p_agent_id UUID, p_lease_token UUID, p_to_status cad_job_status_enum, p_lease_seconds INTEGER, p_detail JSONB)
RETURNS cad_jobs
LANGUAGE plpgsql AS $$
DECLARE
  v_job cad_jobs%ROWTYPE;
  v_allowed BOOLEAN;
BEGIN
  SELECT * INTO v_job FROM cad_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.agent_id IS DISTINCT FROM p_agent_id OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.status NOT IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING') THEN
    RAISE EXCEPTION 'CAD_LEASE_LOST' USING ERRCODE = 'P0001';
  END IF;

  IF p_to_status IS NOT NULL AND p_to_status <> v_job.status THEN
    v_allowed := (v_job.status, p_to_status) IN (
      ('CLAIMED'::cad_job_status_enum, 'CONVERTING'::cad_job_status_enum),
      ('CONVERTING'::cad_job_status_enum, 'RUNNING_QC'::cad_job_status_enum),
      ('RUNNING_QC'::cad_job_status_enum, 'UPLOADING'::cad_job_status_enum),
      ('CLAIMED'::cad_job_status_enum, 'UPLOADING'::cad_job_status_enum)  -- resume after an upload-only retry
    );
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'CAD_BAD_TRANSITION % -> %', v_job.status, p_to_status USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO cad_job_events (company_id, job_id, agent_id, event_type, from_status, to_status, attempt, detail)
    VALUES (v_job.company_id, v_job.id, p_agent_id, 'STATUS', v_job.status, p_to_status, v_job.attempt, COALESCE(p_detail, '{}'::jsonb));
    UPDATE cad_jobs SET status = p_to_status,
      started_at = CASE WHEN p_to_status = 'CONVERTING' THEN now() ELSE started_at END,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds), updated_at = now()
    WHERE id = p_job_id RETURNING * INTO v_job;
  ELSE
    UPDATE cad_jobs SET lease_expires_at = now() + make_interval(secs => p_lease_seconds), updated_at = now()
    WHERE id = p_job_id RETURNING * INTO v_job;
  END IF;
  RETURN v_job;
END $$;

-- ── cad_sweep_leases ───────────────────────────────────────────────────────
-- Recovers jobs whose owner stopped renewing (workstation restart, network loss, agent or AutoCAD
-- crash) or that ran past timeout_seconds + p_grace_s. Back to WAITING with exponential backoff
-- while attempts remain, FAILED after max_attempts. Returns one row per job it touched.
CREATE OR REPLACE FUNCTION cad_sweep_leases(p_grace_s INTEGER, p_backoff_base_s INTEGER)
RETURNS TABLE(job_id UUID, company_id UUID, action TEXT)
LANGUAGE plpgsql AS $$
DECLARE
  r cad_jobs%ROWTYPE;
  v_reason TEXT;
  v_to cad_job_status_enum;
BEGIN
  FOR r IN
    SELECT * FROM cad_jobs j
     WHERE j.status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')
       AND (j.lease_expires_at < now()
            OR (j.started_at IS NOT NULL AND j.started_at + make_interval(secs => j.timeout_seconds + GREATEST(p_grace_s, 0)) < now()))
     FOR UPDATE SKIP LOCKED
  LOOP
    v_reason := CASE WHEN r.lease_expires_at < now() THEN 'LEASE_EXPIRED' ELSE 'TIMEOUT' END;
    v_to := CASE WHEN r.attempt >= r.max_attempts THEN 'FAILED'::cad_job_status_enum ELSE 'WAITING'::cad_job_status_enum END;
    UPDATE cad_jobs SET
      status = v_to, agent_id = NULL, lease_token = NULL, lease_expires_at = NULL,
      next_attempt_at = CASE WHEN v_to = 'WAITING' THEN now() + make_interval(secs => p_backoff_base_s * (2 ^ GREATEST(r.attempt - 1, 0))::INTEGER) ELSE NULL END,
      finished_at = CASE WHEN v_to = 'FAILED' THEN now() ELSE NULL END,
      error_message = CASE WHEN v_to = 'FAILED'
        THEN format('The CAD workstation stopped responding (%s) on attempt %s of %s.', lower(replace(v_reason, '_', ' ')), r.attempt, r.max_attempts)
        ELSE r.error_message END,
      updated_at = now()
    WHERE id = r.id;
    UPDATE cad_agents a SET current_job_id = NULL WHERE a.id = r.agent_id AND a.current_job_id = r.id;
    INSERT INTO cad_job_events (company_id, job_id, agent_id, event_type, from_status, to_status, attempt, detail)
    VALUES (r.company_id, r.id, r.agent_id, v_reason, r.status, v_to, r.attempt, jsonb_build_object('lease_expires_at', r.lease_expires_at));
    job_id := r.id; company_id := r.company_id; action := v_reason || '->' || v_to::TEXT;
    RETURN NEXT;
  END LOOP;
END $$;

INSERT INTO _migrations (filename) VALUES ('129_cad_agents.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
