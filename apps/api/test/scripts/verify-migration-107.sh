#!/usr/bin/env bash
# Verifies migration 107 and its rollback against a DISPOSABLE local PostgreSQL database with synthetic data.
# Refuses anything that is not localhost and named *scratch*/*test*. Never run it against a real database.
#
#   PGHOST=localhost PGUSER=scratch_admin PGPASSWORD=... ./verify-migration-107.sh m4os_scratch_m107
#
# Builds the schema from migrations 001-105 only (NOT 106, NOT 107), inserts two pre-107 ("legacy") API keys,
# then applies 107 twice, checks the backfill / defaults / RLS / constraint, runs the rollback, and re-applies.
set -euo pipefail
DB="${1:?database name}"; HOST="${PGHOST:-localhost}"
[[ "$HOST" == "localhost" || "$HOST" == "127.0.0.1" ]] || { echo "refusing: host must be local"; exit 2; }
[[ "$DB" =~ (scratch|test) ]] || { echo "refusing: database name must contain scratch or test"; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"; MIG="$HERE/../../src/database/migrations"; DOWN="$HERE/../../../../docs/security/rollback/107_down.sql"
P() { psql -v ON_ERROR_STOP=1 -q -At "$@"; }
P -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" -c "CREATE DATABASE \"$DB\""
P -d "$DB" -c "CREATE TABLE IF NOT EXISTS _migrations (filename text primary key, applied_at timestamptz default now())"
for f in $(ls "$MIG"/*.sql | sort); do
  n="$(basename "$f")"; num="${n%%_*}"
  [[ "$num" > "105" ]] && continue
  P -d "$DB" -f "$f" >/dev/null 2>&1 || { echo "migration $n failed"; exit 1; }
done
echo "schema built from 001-105"
P -d "$DB" <<'SQL' >/dev/null
INSERT INTO companies (id,name,slug) VALUES ('11111111-1111-4111-8111-111111111111','Scratch A','scratch-a'),('22222222-2222-4222-8222-222222222222','Scratch B','scratch-b');
INSERT INTO users (id,company_id,email,first_name,last_name,company_role) VALUES
 ('a0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','sa@a.test','S','A','super_admin'),
 ('b0000000-0000-4000-8000-000000000006','22222222-2222-4222-8222-222222222222','ca@b.test','C','B','company_admin');
INSERT INTO api_keys (company_id,name,key_prefix,key_hash,created_by) VALUES
 ('11111111-1111-4111-8111-111111111111','pre-107 A','rc_live_aaaa','hash-a','a0000000-0000-4000-8000-000000000001'),
 ('22222222-2222-4222-8222-222222222222','pre-107 B','rc_live_bbbb','hash-b','b0000000-0000-4000-8000-000000000006');
SQL
ok() { [[ "$2" == "$3" ]] && echo "PASS $1" || { echo "FAIL $1: expected [$3] got [$2]"; exit 1; }; }
P -d "$DB" -f "$MIG/107_api_key_project_scopes.sql" >/dev/null 2>&1
P -d "$DB" -f "$MIG/107_api_key_project_scopes.sql" >/dev/null 2>&1   # second run: idempotent
ok "pre-existing keys backfilled to legacy_all" "$(P -d "$DB" -c "SELECT string_agg(project_access, ',' ORDER BY name) FROM api_keys")" "legacy_all,legacy_all"
ok "new default is scoped" "$(P -d "$DB" -c "INSERT INTO api_keys (company_id,name,key_prefix,key_hash,created_by) VALUES ('11111111-1111-4111-8111-111111111111','new','p','h3','a0000000-0000-4000-8000-000000000001') RETURNING project_access")" "scoped"
ok "invalid value rejected" "$(P -d "$DB" -c "DO \$\$ BEGIN INSERT INTO api_keys (company_id,name,key_prefix,key_hash,created_by,project_access) VALUES ('11111111-1111-4111-8111-111111111111','bad','p','h4','a0000000-0000-4000-8000-000000000001','x'); EXCEPTION WHEN check_violation THEN RAISE NOTICE 'rejected'; END \$\$" 2>&1 | grep -c rejected || true)" "1"
ok "RLS enabled and forced on api_key_projects" "$(P -d "$DB" -c "SELECT relrowsecurity::text||relforcerowsecurity::text FROM pg_class WHERE relname='api_key_projects'")" "truetrue"
ok "api_keys policy guards the empty company setting" "$(P -d "$DB" -c "SELECT (qual LIKE '%CASE%')::text FROM pg_policies WHERE tablename='api_keys' AND policyname='tenant_isolation'")" "true"
P -d "$DB" -f "$DOWN" >/dev/null
ok "rollback: scoped keys revoked before the column is dropped" "$(P -d "$DB" -c "SELECT count(*) FROM api_keys WHERE revoked_at IS NOT NULL")" "1"
ok "rollback: column and table removed" "$(P -d "$DB" -c "SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name='api_keys' AND column_name='project_access')||'/'||coalesce(to_regclass('api_key_projects')::text,'none')")" "0/none"
ok "rollback: original 056 policy restored" "$(P -d "$DB" -c "SELECT (qual NOT LIKE '%CASE%')::text FROM pg_policies WHERE tablename='api_keys' AND policyname='tenant_isolation'")" "true"
P -d "$DB" -f "$MIG/107_api_key_project_scopes.sql" >/dev/null 2>&1
ok "re-apply after rollback keeps both legacy keys legacy_all" "$(P -d "$DB" -c "SELECT count(*) FROM api_keys WHERE project_access='legacy_all' AND name LIKE 'pre-107%'")" "2"
echo "ALL CHECKS PASSED on $DB (migrations 106 was never applied)"
