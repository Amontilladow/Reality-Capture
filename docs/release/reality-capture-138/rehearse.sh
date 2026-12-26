#!/usr/bin/env bash
# Rehearse the release on a COPY of production: restore a database export into a throwaway LOCAL database, apply the
# pending migrations with the real release runner (first against a held lock, then for real), compare every record,
# re-run it, then run the documented schema rollback. It connects to localhost only and never touches production.
# The export you pass in is only read.
#
#   PGSUPERPASSWORD=... bash rehearse.sh <export.dir.tar.gz | export directory>
# Needs: PostgreSQL 16 running locally, psql/pg_restore/dropdb on PATH, and `pnpm --filter api build` done in this
# repository. PGPORT (default 5432) selects the server; OUT selects where the report is written.
# Exit code: 0 passed; 70 every check passed but cleanup failed; anything else failed.
set -euo pipefail
[ $# -eq 1 ] && [ -e "$1" ] || { echo "usage: bash rehearse.sh <export.dir.tar.gz | export directory>" >&2; exit 2; }
INPUT=$(realpath "$1"); HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../.." && pwd)
PORT=${PGPORT:-5432}; DB=release_rehearsal; OUT=${OUT:-$(mktemp -d)}; mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
export PGPASSWORD=${PGSUPERPASSWORD:-postgres}
unset PGHOSTADDR PGSERVICE   # either one could point "localhost" somewhere else
P() { psql -h localhost -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
Q() { P -d "$DB" -At "$@" | tr -d '\r'; }
: > "$OUT/steps.txt"; : > "$OUT/meta.txt"; rm -f "$OUT/evidence.json" "$OUT/evidence.txt" "$OUT/before.txt" "$OUT/after.txt"
meta() { echo "$1=$2" >> "$OUT/meta.txt"; }
STEP="setup"
step() { STEP="$1"; echo "== $STEP"; }
pass() { printf 'PASS\t%s\n' "$STEP" >> "$OUT/steps.txt"; }
fail() { echo "FAILED: $STEP: $1" >&2; exit 1; }

CREATED_DB=""; CREATED_ROLES=""; WORK=""
cleanup() {
  status=$?; trap - EXIT INT TERM; set +e; problems=0
  [ "$status" -ne 0 ] && printf 'FAIL\t%s\n' "$STEP" >> "$OUT/steps.txt"
  if [ -n "$CREATED_DB" ]; then
    PGPASSWORD=${PGSUPERPASSWORD:-postgres} dropdb -h localhost -p "$PORT" -U postgres --if-exists --force "$DB" ||
      { echo "CLEANUP FAILED: database $DB was not dropped. It holds a copy of the export; drop it by hand." >&2; problems=1; }
  fi
  for role in $CREATED_ROLES; do
    PGPASSWORD=${PGSUPERPASSWORD:-postgres} P -d postgres -c "DROP ROLE IF EXISTS $role" ||
      { echo "CLEANUP FAILED: role $role was not dropped." >&2; problems=1; }
  done
  if [ -n "$WORK" ]; then
    chmod -R u+w "$WORK"
    rm -rf "$WORK" || { echo "CLEANUP FAILED: $WORK was not removed. It holds a copy of the export." >&2; problems=1; }
  fi
  [ "$status" -eq 0 ] && [ "$problems" -ne 0 ] && status=70
  meta cleanup "$([ "$problems" -eq 0 ] && echo ok || echo FAILED)"; meta exit_code "$status"
  node "$HERE/report.js" "$OUT" || { echo "could not write the report" >&2; [ "$status" -eq 0 ] && status=1; }
  echo "Report: $OUT/report.md and report.json (exit code $status)"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

meta started_utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; meta commit "$(git -C "$REPO" rev-parse HEAD 2>/dev/null || echo unknown)"

step "export is readable"
# Work on a private, writable copy: the export may sit in a read-only folder, and it must never be changed.
WORK=$(mktemp -d); mkdir "$WORK/x"
if [ -d "$INPUT" ]; then cp -r "$INPUT/." "$WORK/x"; else tar -xzf "$INPUT" -C "$WORK/x"; fi
chmod -R u+w "$WORK/x"
TOC=$(find "$WORK/x" -name toc.dat | head -1); [ -n "$TOC" ] || fail "no toc.dat in the export"
DUMP=$(dirname "$TOC")
pg_restore -l "$DUMP" > "$WORK/toc.txt"
meta export_created "$(sed -n 's/^; Archive created at //p' "$WORK/toc.txt" | tr -d '\r')"
meta export_server_version "$(sed -n 's/^; *Dumped from database version: //p' "$WORK/toc.txt" | tr -d '\r')"
meta local_server_version "$(P -d postgres -Atc 'SHOW server_version' | tr -d '\r')"
pass

step "restore into a throwaway local database"
for role in mig_owner app_user; do
  [ -n "$(P -d postgres -Atc "SELECT 1 FROM pg_roles WHERE rolname='$role'")" ] && continue
  if [ "$role" = mig_owner ]; then P -d postgres -c "CREATE ROLE mig_owner LOGIN PASSWORD 'x' NOSUPERUSER NOBYPASSRLS"
  else P -d postgres -c "CREATE ROLE app_user LOGIN PASSWORD 'x'"; fi
  CREATED_ROLES="$CREATED_ROLES $role"
done
P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"; CREATED_DB=1
pg_restore -h localhost -p "$PORT" -U postgres -d $DB --no-owner --no-privileges --exit-on-error "$DUMP"
# Migrate as a non-superuser table owner, so forced row security applies as it can in production.
P -d $DB -c "GRANT USAGE, CREATE ON SCHEMA public TO mig_owner" \
  -c "DO \$\$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO mig_owner', r.tablename); END LOOP; END \$\$;"
pass

export DB_HOST=localhost DB_PORT=$PORT DB_NAME=$DB DB_MIGRATOR_USER=mig_owner DB_MIGRATOR_PASSWORD=x DB_SSL=false
export DB_PASSWORD= S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY_ID= S3_SECRET_ACCESS_KEY=   # no password sync, no storage access
cd "$REPO/apps/api"
[ -f dist/database/run-migrations.js ] || fail "build the API first: pnpm --filter api build"
rm -rf dist/database/migrations && cp -r src/database/migrations dist/database/migrations   # as apps/api/Dockerfile does

FORCED="SELECT count(*) FROM pg_class WHERE relforcerowsecurity"
STATE="SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name='captures' AND column_name='origin')||' '||(SELECT count(*) FROM _migrations WHERE filename='138_reality_capture.sql')||' '||($FORCED)"

step "inventory and checksums before"
REPORT_JSON="$OUT/evidence.json" node "$HERE/evidence-report.js" | tee "$OUT/evidence.txt"
node "$HERE/snapshot.js" > "$OUT/before.txt"
FORCED_BEFORE=$(Q -c "$FORCED"); STATE_BEFORE=$(Q -c "$STATE")
[ "${STATE_BEFORE%% *}" = 0 ] || fail "the export already has migration 138"
pass

step "a held lock stops the migration after the lock timeout and changes nothing"
PGAPPNAME=rehearse_lock psql -h localhost -p "$PORT" -U postgres -d $DB -q -c "BEGIN; LOCK TABLE captures IN ACCESS SHARE MODE; SELECT pg_sleep(120)" >/dev/null 2>&1 &
HOLDER=$!
HELD="SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name='rehearse_lock' AND l.relation='captures'::regclass AND l.granted"
for _ in $(seq 50); do [ "$(Q -c "$HELD")" != 0 ] && break; sleep 0.2; done
[ "$(Q -c "$HELD")" != 0 ] || fail "could not take the test lock"
if node dist/database/run-migrations.js > "$OUT/lock-timeout.log" 2>&1; then fail "the runner succeeded despite the lock"; fi
grep -q "lock timeout" "$OUT/lock-timeout.log" || fail "the runner failed for another reason, see $OUT/lock-timeout.log"
Q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='rehearse_lock'" >/dev/null
wait $HOLDER || true
[ "$(Q -c "$STATE")" = "$STATE_BEFORE" ] || fail "the failed migration left a change behind"
node "$HERE/snapshot.js" | diff "$OUT/before.txt" - || fail "data changed"
pass

step "retry: release migration runner"
node dist/database/run-migrations.js > "$OUT/migrate.log" 2>&1 || { cat "$OUT/migrate.log"; fail "the runner failed"; }
grep -vE '^ +SKIP' "$OUT/migrate.log"
pass

step "every record matches before and after"
node "$HERE/snapshot.js" > "$OUT/after.txt"
diff "$OUT/before.txt" "$OUT/after.txt" || fail "rows differ"
echo "IDENTICAL"; cat "$OUT/after.txt"
[ "$(Q -c "$FORCED AND relname <> 'plan_registrations'")" = "$FORCED_BEFORE" ] || fail "forced row security was not restored"
pass

step "evidence classification"
Q -c "SELECT 'origin '||origin||' = '||count(*) FROM captures GROUP BY origin ORDER BY 1; SELECT 'camera_map '||camera_map||' = '||count(*) FROM drawings GROUP BY camera_map ORDER BY 1"
EXPECTED=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).evidence.A' "$OUT/evidence.json" | tr -d '\r')
TAGGED=$(Q -c "SELECT count(*) FROM captures WHERE origin <> 'site'")
[ "$TAGGED" = "$EXPECTED" ] || fail "$TAGGED captures tagged, the report expected $EXPECTED"
pass

step "second run of the runner and of the SQL changes nothing"
node dist/database/run-migrations.js | tail -2
PGPASSWORD=x psql -h localhost -p "$PORT" -U mig_owner -d $DB -v ON_ERROR_STOP=1 -q -f src/database/migrations/138_reality_capture.sql >/dev/null
node "$HERE/snapshot.js" | diff "$OUT/after.txt" - || fail "rows differ"
pass

step "documented schema rollback"
sed -n '/^## 5. Rollback/,$p' "$HERE/README.md" | sed -n '/^    BEGIN;/,/^    COMMIT;/p' | sed 's/^    //' > "$WORK/rollback.sql"
[ -s "$WORK/rollback.sql" ] || fail "no rollback SQL found in README.md"
PGPASSWORD=x psql -h localhost -p "$PORT" -U mig_owner -d $DB -v ON_ERROR_STOP=1 -q -f "$WORK/rollback.sql"
[ "$(Q -c "$STATE")" = "$STATE_BEFORE" ] || fail "the schema was not fully rolled back"
node "$HERE/snapshot.js" | diff "$OUT/before.txt" - || fail "rows differ"
echo "IDENTICAL: rollback returns every table to its starting state"
pass
