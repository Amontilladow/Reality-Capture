#!/usr/bin/env bash
# Runs the CAD Agent queue tests against a REAL PostgreSQL (no mocks).
#
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=... ./run-sql-tests.sh
#
# Creates a scratch database (cad_queue_test_<pid>), applies every migration in
# apps/api/src/database/migrations plus pending-migrations 127..129, runs
# cad-queue.test.sql, then two tests that need more than one session:
#   * concurrency: two agents claim at the same moment while one holds its row
#     lock; the second must receive a DIFFERENT job and must not block;
#   * row-level security: under a restricted role, company 1 cannot see
#     company 2's CAD rows.
# The scratch database is dropped at the end unless KEEP_DB=1.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DBDIR="$HERE/../../../database"
DB="cad_queue_test_$$"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

cleanup() { [ "${KEEP_DB:-0}" = "1" ] || dropdb --if-exists "$DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

createdb "$DB"
"${PSQL[@]}" -d "$DB" -c "CREATE TABLE IF NOT EXISTS _migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());"
for f in $(ls "$DBDIR"/migrations/*.sql | sort) "$DBDIR"/pending-migrations/12[7-9]_*.sql; do
  "${PSQL[@]}" -d "$DB" -f "$f" >/dev/null 2>&1 || { echo "migration failed: $f"; "${PSQL[@]}" -d "$DB" -f "$f"; exit 1; }
done
# Applying 129 a second time must be harmless (the runner may retry a failed deploy).
"${PSQL[@]}" -d "$DB" -f "$DBDIR/pending-migrations/129_cad_agents.sql" >/dev/null 2>&1
echo "PASS T0 migrations 001..129 applied; 129 re-applied idempotently"

"${PSQL[@]}" -d "$DB" -f "$HERE/cad-queue.test.sql" 2>&1 | sed -n 's/.*NOTICE:  //p'

# ── Concurrency: SKIP LOCKED ────────────────────────────────────────────────
"${PSQL[@]}" -d "$DB" <<'SQL'
UPDATE cad_jobs SET status = 'CANCELLED', agent_id = NULL, lease_token = NULL WHERE status <> 'CANCELLED';
UPDATE cad_agents SET current_job_id = NULL;
INSERT INTO cad_jobs (id, company_id, project_id, source_output_path, source_filename, source_storage_key, created_at) VALUES
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', 'c/1.dxf', '1.dxf', 'k', now() - interval '2 min'),
  ('00000000-0000-0000-0000-0000000002a2', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', 'c/2.dxf', '2.dxf', 'k', now() - interval '1 min');
SQL
OUT1="$(mktemp)"; OUT2="$(mktemp)"
( "${PSQL[@]}" -d "$DB" -At -c "BEGIN; SELECT id FROM cad_claim_job('00000000-0000-0000-0000-00000000aa01', true, 120, 0); SELECT pg_sleep(3); COMMIT;" > "$OUT1" ) &
sleep 1
START=$(date +%s%N)
"${PSQL[@]}" -d "$DB" -At -c "SELECT id FROM cad_claim_job('00000000-0000-0000-0000-00000000aa02', true, 120, 0);" > "$OUT2"
ELAPSED_MS=$(( ($(date +%s%N) - START) / 1000000 ))
wait
J1="$(grep -E '^[0-9a-f-]{36}$' "$OUT1" | head -1)"; J2="$(grep -E '^[0-9a-f-]{36}$' "$OUT2" | head -1)"
[ -n "$J1" ] && [ -n "$J2" ] && [ "$J1" != "$J2" ] || { echo "FAIL concurrency: J1=$J1 J2=$J2"; exit 1; }
[ "$ELAPSED_MS" -lt 1500 ] || { echo "FAIL concurrency: second claim blocked ${ELAPSED_MS} ms"; exit 1; }
echo "PASS T12 concurrent claims get different jobs without blocking (second claim ${ELAPSED_MS} ms)"

# ── Row-level security under a restricted role ──────────────────────────────
"${PSQL[@]}" -d "$DB" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cad_rls_tester') THEN CREATE ROLE cad_rls_tester NOLOGIN; END IF;
END $$;
GRANT SELECT ON cad_jobs, cad_agents, cad_job_events, cad_agent_enrollment_codes TO cad_rls_tester;
SET ROLE cad_rls_tester;
SET app.current_company_id = '00000000-0000-0000-0000-0000000000c1';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM cad_jobs WHERE company_id = '00000000-0000-0000-0000-0000000000c2') = 0, 'RLS leaked company 2 jobs';
  ASSERT (SELECT count(*) FROM cad_agents WHERE company_id = '00000000-0000-0000-0000-0000000000c2') = 0, 'RLS leaked company 2 agents';
  ASSERT (SELECT count(*) FROM cad_jobs) > 0, 'RLS hid own company jobs';
  RAISE NOTICE 'PASS T13 row-level security separates companies';
END $$;
RESET ROLE;
SQL
echo "ALL CAD QUEUE SQL TESTS PASSED"
