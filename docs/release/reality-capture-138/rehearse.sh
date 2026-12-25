#!/usr/bin/env bash
# Rehearse the release on a COPY of production: restore a database export into a throwaway LOCAL database, run the
# evidence report, apply the pending migrations with the real release runner, compare every record, re-run it, then
# run the documented schema rollback. It connects to localhost only and never touches production.
#
#   PGSUPERPASSWORD=... bash rehearse.sh <export.dir.tar.gz | export directory>
# Needs: PostgreSQL 16 running locally, and `pnpm --filter api build` done in this repository.
set -euo pipefail
INPUT=$(realpath "$1"); HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../.." && pwd)
PORT=${PGPORT:-5432}; DB=release_rehearsal; OUT=${OUT:-$(mktemp -d)}
export PGPASSWORD=${PGSUPERPASSWORD:-postgres}
P() { psql -h localhost -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q "$@"; }

WORK=$(mktemp -d); trap 'rm -rf "$WORK"; PGPASSWORD=${PGSUPERPASSWORD:-postgres} dropdb -h localhost -p "$PORT" -U postgres --if-exists $DB' EXIT
if [ -d "$INPUT" ]; then cp -r "$INPUT" "$WORK/x"; else mkdir "$WORK/x"; tar -xzf "$INPUT" -C "$WORK/x"; fi
DUMP=$(dirname "$(find "$WORK/x" -name toc.dat | head -1)")
P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
P -d postgres -c "DO \$\$ BEGIN CREATE ROLE mig_owner LOGIN PASSWORD 'x' NOSUPERUSER NOBYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;" \
  -c "DO \$\$ BEGIN CREATE ROLE app_user LOGIN PASSWORD 'x'; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;"
pg_restore -h localhost -p "$PORT" -U postgres -d $DB --no-owner --no-privileges --exit-on-error "$DUMP"
# Migrate as a non-superuser table owner, so forced row security applies as it can in production.
P -d $DB -c "GRANT USAGE, CREATE ON SCHEMA public TO mig_owner" \
  -c "DO \$\$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO mig_owner', r.tablename); END LOOP; END \$\$;"

export DB_HOST=localhost DB_PORT=$PORT DB_NAME=$DB DB_MIGRATOR_USER=mig_owner DB_MIGRATOR_PASSWORD=x DB_SSL=false
export DB_PASSWORD= S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY_ID= S3_SECRET_ACCESS_KEY=   # no password sync, no storage access
cd "$REPO/apps/api"
rm -rf dist/database/migrations && cp -r src/database/migrations dist/database/migrations   # as apps/api/Dockerfile does
echo "== evidence report"; node "$HERE/evidence-report.js" | tee "$OUT/evidence.txt"
node "$HERE/snapshot.js" > "$OUT/before.txt"
echo "== release migration runner"; node dist/database/run-migrations.js | grep -vE '^ +SKIP'
node "$HERE/snapshot.js" > "$OUT/after.txt"
echo "== comparison"; diff "$OUT/before.txt" "$OUT/after.txt" && echo "IDENTICAL: every table matches before and after"
cat "$OUT/after.txt"
P -d $DB -Atc "select 'origin '||origin||' = '||count(*) from captures group by origin order by 1; select 'camera_map '||camera_map||' = '||count(*) from drawings group by camera_map order by 1; select 'forced row security tables = '||count(*) from pg_class where relforcerowsecurity and relname in ('captures','drawings','locations','issue_captures','qaqc_captures')"
echo "== second run of the runner and of the SQL (must change nothing)"; node dist/database/run-migrations.js | tail -2
PGPASSWORD=x psql -h localhost -p "$PORT" -U mig_owner -d $DB -v ON_ERROR_STOP=1 -q -f src/database/migrations/138_reality_capture.sql >/dev/null
node "$HERE/snapshot.js" | diff "$OUT/after.txt" - && echo IDENTICAL
echo "== documented schema rollback"
sed -n '/^## 5. Rollback/,$p' "$HERE/README.md" | sed -n '/^    BEGIN;/,/^    COMMIT;/p' | sed 's/^    //' > "$WORK/rollback.sql"
PGPASSWORD=x psql -h localhost -p "$PORT" -U mig_owner -d $DB -v ON_ERROR_STOP=1 -q -f "$WORK/rollback.sql"
node "$HERE/snapshot.js" | diff "$OUT/before.txt" - && echo "IDENTICAL: rollback returns every table to its starting state"
echo "Results kept in $OUT"
