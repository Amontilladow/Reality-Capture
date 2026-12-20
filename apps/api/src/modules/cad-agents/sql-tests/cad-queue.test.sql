-- Real-PostgreSQL tests for migration 129 (CAD Agent queue). Run with run-sql-tests.sh against a scratch
-- database that already has migrations 001..129 applied. Every check is an ASSERT: the script stops at the
-- first failure (psql -v ON_ERROR_STOP=1). Nothing here is mocked: these are the functions the API calls.
\set ON_ERROR_STOP 1

-- Fixtures: two companies, so tenant separation is part of every claim.
INSERT INTO companies (id, name, slug) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'Co One', 'cad-test-co-one'),
  ('00000000-0000-0000-0000-0000000000c2', 'Co Two', 'cad-test-co-two');
INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'cad1@test.local', 'C', 'One', 'company_admin'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000c2', 'cad2@test.local', 'C', 'Two', 'company_admin');
INSERT INTO projects (id, company_id, name, created_by) VALUES
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1', 'P1', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000c2', 'P2', '00000000-0000-0000-0000-0000000000a2');
INSERT INTO gis_prep_jobs (id, company_id, project_id, profile, source_filename, source_storage_key, settings, created_by) VALUES
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1',
   'bdms_building', 'a.dxf', 'k/a.dxf', '{}', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO cad_agents (id, company_id, name, token_hash) VALUES
  ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000c1', 'WS-A1', repeat('1', 64)),
  ('00000000-0000-0000-0000-00000000aa02', '00000000-0000-0000-0000-0000000000c1', 'WS-A2', repeat('2', 64)),
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-0000000000c2', 'WS-B1', repeat('3', 64)),
  ('00000000-0000-0000-0000-00000000aa09', '00000000-0000-0000-0000-0000000000c1', 'WS-REVOKED', repeat('4', 64));
UPDATE cad_agents SET revoked_at = now() WHERE name = 'WS-REVOKED';

-- Three waiting jobs for company 1 (oldest first), one older job for company 2.
INSERT INTO cad_jobs (id, company_id, project_id, gis_prep_job_id, source_output_path, source_filename, source_storage_key, created_at) VALUES
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000f1', 'output/F1.dxf', 'F1.dxf', 'k/F1.dxf', now() - interval '30 min'),
  ('00000000-0000-0000-0000-0000000001a2', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000f1', 'output/F2.dxf', 'F2.dxf', 'k/F2.dxf', now() - interval '20 min'),
  ('00000000-0000-0000-0000-0000000001a3', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000f1', 'output/F3.dxf', 'F3.dxf', 'k/F3.dxf', now()),
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e2', NULL, 'output/X.dxf', 'X.dxf', 'k/X.dxf', now() - interval '1 hour');

-- T1: idle agent A1 gets the oldest job of its own company, never company 2's older job.
DO $$ DECLARE j cad_jobs; BEGIN
  SELECT * INTO j FROM cad_claim_job('00000000-0000-0000-0000-00000000aa01', true, 120, 120);
  ASSERT j.id = '00000000-0000-0000-0000-0000000001a1', 'T1 oldest own-company job';
  ASSERT j.status = 'CLAIMED' AND j.attempt = 1 AND j.lease_token IS NOT NULL, 'T1 claimed with lease';
  ASSERT j.lease_expires_at > now() + interval '100 s', 'T1 lease length';
  ASSERT (SELECT current_job_id FROM cad_agents WHERE id = '00000000-0000-0000-0000-00000000aa01') = j.id, 'T1 agent current job';
  ASSERT (SELECT count(*) FROM cad_job_events WHERE job_id = j.id AND event_type = 'CLAIMED') = 1, 'T1 audit event';
  RAISE NOTICE 'PASS T1 claim oldest own-company job';
END $$;

-- T2: one active job per workstation: A1 gets nothing while it holds a job.
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM cad_claim_job('00000000-0000-0000-0000-00000000aa01', true, 120, 120)), 'T2 second claim must be empty';
  RAISE NOTICE 'PASS T2 one active job per workstation';
END $$;

-- T3: the database index refuses a second active job even if a faulty caller bypasses the function.
DO $$ BEGIN
  BEGIN
    UPDATE cad_jobs SET status = 'CLAIMED', agent_id = '00000000-0000-0000-0000-00000000aa01' WHERE id = '00000000-0000-0000-0000-0000000001a2';
    RAISE EXCEPTION 'T3 expected unique violation';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS T3 unique index enforces one active job per agent';
END $$;

-- T4: a busy (not idle) workstation is only given jobs that already waited past the grace period.
DO $$ DECLARE j cad_jobs; BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM cad_claim_job('00000000-0000-0000-0000-00000000aa02', false, 120, 3600)), 'T4 busy agent waits';
  SELECT * INTO j FROM cad_claim_job('00000000-0000-0000-0000-00000000aa02', false, 120, 600);
  ASSERT j.id = '00000000-0000-0000-0000-0000000001a2', 'T4 busy agent takes the job that waited long enough';
  RAISE NOTICE 'PASS T4 idle workstations preferred';
END $$;

-- T5: tenant separation and revocation.
DO $$ DECLARE j cad_jobs; BEGIN
  SELECT * INTO j FROM cad_claim_job('00000000-0000-0000-0000-00000000bb01', true, 120, 120);
  ASSERT j.id = '00000000-0000-0000-0000-0000000001b1', 'T5 company 2 agent gets company 2 job';
  ASSERT NOT EXISTS (SELECT 1 FROM cad_claim_job('00000000-0000-0000-0000-00000000aa09', true, 120, 120)), 'T5 revoked agent gets nothing';
  RAISE NOTICE 'PASS T5 tenant separation and revoked agent refused';
END $$;

-- T6: transitions follow the lease and the allowed order.
DO $$ DECLARE j cad_jobs; tok UUID; BEGIN
  SELECT lease_token INTO tok FROM cad_jobs WHERE id = '00000000-0000-0000-0000-0000000001a1';
  j := cad_transition('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa01', tok, 'CONVERTING', 120, '{}');
  ASSERT j.status = 'CONVERTING' AND j.started_at IS NOT NULL, 'T6 converting';
  BEGIN
    PERFORM cad_transition('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa01', gen_random_uuid(), 'RUNNING_QC', 120, '{}');
    RAISE EXCEPTION 'T6 expected CAD_LEASE_LOST';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAD_LEASE_LOST', 'T6 wrong token -> ' || SQLERRM; END;
  BEGIN
    PERFORM cad_transition('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa02', tok, 'RUNNING_QC', 120, '{}');
    RAISE EXCEPTION 'T6 expected CAD_LEASE_LOST for other agent';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAD_LEASE_LOST', 'T6 other agent -> ' || SQLERRM; END;
  BEGIN
    PERFORM cad_transition('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa01', tok, 'COMPLETED', 120, '{}');
    RAISE EXCEPTION 'T6 expected CAD_BAD_TRANSITION';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'CAD_BAD_TRANSITION%', 'T6 skip -> ' || SQLERRM; END;
  j := cad_transition('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000aa01', tok, NULL, 300, '{}');
  ASSERT j.status = 'CONVERTING' AND j.lease_expires_at > now() + interval '280 s', 'T6 renewal keeps status, extends lease';
  ASSERT (SELECT count(*) FROM cad_job_events WHERE job_id = j.id AND event_type = 'STATUS') = 1, 'T6 one status event';
  RAISE NOTICE 'PASS T6 lease-checked transitions';
END $$;

-- T7: an expired lease (workstation off / network lost / crash) returns the job to WAITING with backoff;
-- the stale owner can no longer write; the attempt count is kept.
DO $$ DECLARE r RECORD; tok UUID; j cad_jobs; BEGIN
  SELECT lease_token INTO tok FROM cad_jobs WHERE id = '00000000-0000-0000-0000-0000000001a1';
  UPDATE cad_jobs SET lease_expires_at = now() - interval '1 s' WHERE id = '00000000-0000-0000-0000-0000000001a1';
  SELECT * INTO r FROM cad_sweep_leases(60, 30) s WHERE s.job_id = '00000000-0000-0000-0000-0000000001a1';
  ASSERT r.action = 'LEASE_EXPIRED->WAITING', 'T7 action ' || coalesce(r.action, 'none');
  SELECT * INTO j FROM cad_jobs WHERE id = '00000000-0000-0000-0000-0000000001a1';
  ASSERT j.status = 'WAITING' AND j.agent_id IS NULL AND j.lease_token IS NULL AND j.attempt = 1, 'T7 requeued';
  ASSERT j.next_attempt_at > now() + interval '20 s', 'T7 backoff';
  ASSERT (SELECT current_job_id FROM cad_agents WHERE id = '00000000-0000-0000-0000-00000000aa01') IS NULL, 'T7 agent freed';
  BEGIN
    PERFORM cad_transition(j.id, '00000000-0000-0000-0000-00000000aa01', tok, 'RUNNING_QC', 120, '{}');
    RAISE EXCEPTION 'T7 stale owner must be refused';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAD_LEASE_LOST', 'T7 ' || SQLERRM; END;
  RAISE NOTICE 'PASS T7 lease expiry recovery';
END $$;

-- T8: backoff is respected, then after max_attempts the job FAILS with a readable message and stays visible.
DO $$ DECLARE j cad_jobs; r RECORD; BEGIN
  UPDATE cad_jobs SET status = 'CANCELLED' WHERE id = '00000000-0000-0000-0000-0000000001a3';  -- leave one candidate
  ASSERT NOT EXISTS (SELECT 1 FROM cad_claim_job('00000000-0000-0000-0000-00000000aa01', true, 120, 0)), 'T8 backoff blocks claim';
  FOR i IN 2..3 LOOP
    UPDATE cad_jobs SET next_attempt_at = now() - interval '1 s' WHERE id = '00000000-0000-0000-0000-0000000001a1';
    SELECT * INTO j FROM cad_claim_job('00000000-0000-0000-0000-00000000aa01', true, 120, 0);
    ASSERT j.id = '00000000-0000-0000-0000-0000000001a1' AND j.attempt = i, 'T8 reclaim attempt ' || i;
    UPDATE cad_jobs SET lease_expires_at = now() - interval '1 s' WHERE id = j.id;
    SELECT * INTO r FROM cad_sweep_leases(60, 30) s WHERE s.job_id = j.id;
  END LOOP;
  ASSERT r.action = 'LEASE_EXPIRED->FAILED', 'T8 final action ' || r.action;
  SELECT * INTO j FROM cad_jobs WHERE id = '00000000-0000-0000-0000-0000000001a1';
  ASSERT j.status = 'FAILED' AND j.finished_at IS NOT NULL AND j.error_message LIKE '%attempt 3 of 3%', 'T8 failed: ' || coalesce(j.error_message, '');
  ASSERT (SELECT count(*) FROM cad_job_events WHERE job_id = j.id) >= 7, 'T8 full audit trail';
  RAISE NOTICE 'PASS T8 max retries then FAILED, history kept';
END $$;

-- T9: a run that keeps renewing its lease but exceeds timeout_seconds + grace is recovered too.
DO $$ DECLARE r RECORD; BEGIN
  UPDATE cad_jobs SET started_at = now() - interval '2 hours', status = 'CONVERTING', lease_expires_at = now() + interval '1 min'
   WHERE id = '00000000-0000-0000-0000-0000000001a2';
  SELECT * INTO r FROM cad_sweep_leases(60, 30) s WHERE s.job_id = '00000000-0000-0000-0000-0000000001a2';
  ASSERT r.action = 'TIMEOUT->WAITING', 'T9 ' || coalesce(r.action, 'none');
  RAISE NOTICE 'PASS T9 execution timeout recovery';
END $$;

-- T10: idempotent creation: one live job per GIS output; a new one is allowed once the earlier one ended.
DO $$ BEGIN
  BEGIN
    INSERT INTO cad_jobs (company_id, project_id, gis_prep_job_id, source_output_path, source_filename, source_storage_key)
    VALUES ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000f1', 'output/F2.dxf', 'F2.dxf', 'k');
    RAISE EXCEPTION 'T10 expected unique violation';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO cad_jobs (company_id, project_id, gis_prep_job_id, source_output_path, source_filename, source_storage_key)
  VALUES ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000f1', 'output/F1.dxf', 'F1.dxf', 'k');
  RAISE NOTICE 'PASS T10 one live job per GIS output';
END $$;

-- T11: deleting the GIS job keeps the CAD history (gis_prep_job_id set NULL).
DO $$ BEGIN
  DELETE FROM gis_prep_jobs WHERE id = '00000000-0000-0000-0000-0000000000f1';
  ASSERT (SELECT count(*) FROM cad_jobs WHERE company_id = '00000000-0000-0000-0000-0000000000c1') = 4, 'T11 jobs kept';
  RAISE NOTICE 'PASS T11 GIS job delete keeps CAD history';
END $$;
