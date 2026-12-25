#!/usr/bin/env bash
# Tests rehearse.sh against a made-up export on a DISPOSABLE local PostgreSQL 16. No production data.
#   PGSUPERPASSWORD=... [PGPORT=...] bash test-rehearse.sh      (needs `pnpm --filter api build`)
# Run as a normal user (not root), or the read-only scenarios prove nothing.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../.." && pwd); PORT=${PGPORT:-5432}
export PGPASSWORD=${PGSUPERPASSWORD:-postgres}
T=$(mktemp -d); FIX=rehearsal_fixture
P() { psql -h localhost -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
trap 'chmod -R u+w "$T"; rm -rf "$T"; dropdb -h localhost -p "$PORT" -U postgres --if-exists --force $FIX' EXIT
FAILED=0
check() { if eval "$2"; then echo "  ok    $1"; else echo "  FAIL  $1"; FAILED=1; fi; }
left() { P -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname='release_rehearsal'" | tr -d '\r'; }

runner() { ( cd "$REPO/apps/api" && env DB_HOST=localhost DB_PORT="$PORT" DB_NAME=$FIX DB_MIGRATOR_USER=postgres \
  DB_MIGRATOR_PASSWORD="$PGPASSWORD" DB_SSL=false DB_PASSWORD= S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY_ID= \
  S3_SECRET_ACCESS_KEY= node dist/database/run-migrations.js ); }

build_fixture() {   # schema as production has it today (before 138), plus one record of each kind
  dropdb -h localhost -p "$PORT" -U postgres --if-exists --force $FIX; P -d postgres -c "CREATE DATABASE $FIX"
  ( cd "$REPO/apps/api" && rm -rf dist/database/migrations && cp -r src/database/migrations dist/database/migrations &&
    rm dist/database/migrations/138_reality_capture.sql )
  runner >/dev/null
  P -d $FIX <<'SQL'
INSERT INTO companies (id, name, slug) VALUES ('00000000-0000-0000-0000-0000000000c1', 'T', 't');
INSERT INTO users (id, company_id, email, first_name, last_name, company_role)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 't@t.co', 'T', 'T', 'super_admin');
INSERT INTO projects (id, company_id, name, created_by) VALUES ('00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000c1', 'T', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO issues (id, company_id, project_id, created_by, issue_type, title) VALUES
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
   '00000000-0000-0000-0000-0000000000a1', 'defect', 'Crack');
INSERT INTO captures (id, company_id, project_id, captured_by, capture_type, title, captured_at, original_key,
                      original_size_bytes, original_mime_type)
  SELECT v.id::uuid, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
         '00000000-0000-0000-0000-0000000000a1', 'photo_standard', v.title, NOW(), v.id, 1, 'image/jpeg'
  FROM (VALUES ('00000000-0000-0000-0000-0000000000e1', 'Evidence: Crack'),
               ('00000000-0000-0000-0000-0000000000e2', 'North elevation')) v(id, title);
INSERT INTO issue_captures (issue_id, capture_id, company_id, added_by) VALUES ('00000000-0000-0000-0000-0000000000d1',
  '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1');
SQL
}
export_fixture() { rm -rf "$T/$1"; pg_dump -h localhost -p "$PORT" -U postgres -Fd -f "$T/$1" $FIX; }
rehearse() {   # rehearse <name> <export> [extra PATH]; sets RC
  RC=0; mkdir -p "$T/tmp"
  PATH="${3:+$3:}$PATH" TMPDIR="$T/tmp" OUT="$T/out-$1" PGPORT=$PORT PGSUPERPASSWORD=$PGPASSWORD \
    bash "$HERE/rehearse.sh" "$2" > "$T/$1.log" 2>&1 || RC=$?
}
fingerprint() { find "$1" -type f -exec sha256sum {} + | sort | sha256sum; }
result() { grep -q "\"result\": \"$2\"" "$T/out-$1/report.json"; }
tidy() { check "no rehearsal database left" '[ "$(left)" = 0 ]'; check "no temporary copy left" '[ -z "$(ls -A "$T/tmp")" ]'; }

build_fixture; export_fixture good; tar -czf "$T/good.tar.gz" -C "$T" good

echo "1. successful rehearsal (archive input)"
rehearse ok "$T/good.tar.gz"
check "exit code 0 (got $RC)" '[ $RC = 0 ]'; check "report says PASS" 'result ok PASS'
check "lock timeout step ran and passed" 'grep -q "^PASS.a held lock" "$T/out-ok/steps.txt"'; tidy

echo "2. read-only source export"
chmod -R a-w "$T/good"; BEFORE=$(fingerprint "$T/good"); rehearse ro "$T/good"
check "exit code 0 (got $RC)" '[ $RC = 0 ]'; check "source unchanged" '[ "$(fingerprint "$T/good")" = "$BEFORE" ]'
check "source still read-only" '[ ! -w "$T/good/toc.dat" ] || [ "$(id -u)" = 0 ]'; tidy

echo "3. migration that fails part way"
build_fixture; P -d $FIX -c "CREATE TABLE plan_registrations (id int)"; export_fixture broken
rehearse broken "$T/broken"
check "non-zero exit (got $RC)" '[ $RC != 0 ] && [ $RC != 70 ]'; check "report says FAIL" 'result broken FAIL'; tidy
( cd "$REPO/apps/api" && cp src/database/migrations/138_reality_capture.sql dist/database/migrations/ )
SCHEMA="SELECT count(*) FROM information_schema.columns WHERE table_name IN ('captures','drawings','bim_models','capture_points')"
A=$(P -d $FIX -Atc "$SCHEMA"); RC=0; runner > "$T/direct.log" 2>&1 || RC=$?
check "the runner itself leaves the schema unchanged" '[ $RC != 0 ] && [ "$(P -d $FIX -Atc "$SCHEMA")" = "$A" ]'

echo "4. and 5. lock on a referenced or altered table, then retry"
build_fixture; ( cd "$REPO/apps/api" && cp src/database/migrations/138_reality_capture.sql dist/database/migrations/ )
A=$(P -d $FIX -Atc "$SCHEMA")
for table in captures drawings capture_points projects; do
  P -d $FIX -c "BEGIN; LOCK TABLE $table IN ROW EXCLUSIVE MODE; SELECT pg_sleep(9)" >/dev/null & H=$!; sleep 1
  RC=0; runner > "$T/direct.log" 2>&1 || RC=$?
  check "lock on $table: fails with lock timeout, schema unchanged" \
    '[ $RC != 0 ] && grep -q "lock timeout" "$T/direct.log" && [ "$(P -d $FIX -Atc "$SCHEMA")" = "$A" ]'
  wait $H
done
RC=0; runner > "$T/direct.log" 2>&1 || RC=$?
check "retry after the locks clear applies 138" '[ $RC = 0 ] && grep -q "OK    138_reality_capture.sql" "$T/direct.log"'

echo "6. a difference in the data is a failure"
build_fixture
P -d $FIX -c "CREATE FUNCTION meddle() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.title := NEW.title || ''!''; RETURN NEW; END'" \
  -c "CREATE TRIGGER meddle BEFORE UPDATE ON captures FOR EACH ROW EXECUTE FUNCTION meddle()"
export_fixture meddled; rehearse meddled "$T/meddled"
check "non-zero exit (got $RC)" '[ $RC != 0 ]'; check "caught by the comparison" 'grep -q "FAILED: every record matches" "$T/meddled.log"'; tidy

echo "7. cleanup that fails is reported"
mkdir "$T/shim"; printf '#!/bin/sh\nexit 1\n' > "$T/shim/dropdb"; chmod +x "$T/shim/dropdb"
rehearse dirty "$T/good.tar.gz" "$T/shim"
check "exit code 70 (got $RC)" '[ $RC = 70 ]'; check "says what was left" 'grep -q "CLEANUP FAILED: database" "$T/dirty.log"'
rehearse dirtyfail "$T/broken" "$T/shim"
check "a test failure keeps its own exit code (got $RC)" '[ $RC != 0 ] && [ $RC != 70 ]'
dropdb -h localhost -p "$PORT" -U postgres --if-exists --force release_rehearsal
P -d postgres -c "DROP ROLE IF EXISTS mig_owner" || true

[ $FAILED = 0 ] && echo "ALL SCENARIOS PASSED" || { echo "SOME SCENARIOS FAILED"; for f in "$T"/*.log; do echo "--- $f"; tail -5 "$f"; done; exit 1; }
