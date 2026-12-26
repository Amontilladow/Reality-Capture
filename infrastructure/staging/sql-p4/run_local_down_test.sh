#!/usr/bin/env bash
# BI Phase 4 / S1: proves P90_down.sql on a LOCAL clone of the already-migrated throwaway database, then proves P01..P03 re-apply.
set -euo pipefail; cd "$(dirname "$0")"
: "${DB_HOST:=127.0.0.1}" "${DB_PORT:=55433}" "${SRC_DB:=m4os_p4}" "${DOWN_DB:=m4os_p4_down}"
[ "$DB_HOST" = 127.0.0.1 ] || { echo "local only"; exit 2; }
export PGPASSWORD="$OWNER_PW"; P="psql -h $DB_HOST -p $DB_PORT -U $OWNER_USER -v ON_ERROR_STOP=1 -q -At"
$P -d postgres -c "DROP DATABASE IF EXISTS $DOWN_DB" -c "CREATE DATABASE $DOWN_DB TEMPLATE $SRC_DB"
# Roles are cluster-wide: the source database would keep the readers alive, so the (throwaway) source is dropped once cloned.
$P -d postgres -c "DROP DATABASE $SRC_DB"
before=$($P -d $DOWN_DB -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bi' and c.relname in ('reader_company','drawing_register_status','open_rfis_issues','import_activity','projects','data_freshness')")
$P -d $DOWN_DB -f P90_down.sql
after=$($P -d $DOWN_DB -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bi'")
fn=$($P -d $DOWN_DB -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bi'")
rd=$($P -d $DOWN_DB -c "select count(*) from pg_roles where rolname in ('p4_reader_pilot','p4_reader_other')")
echo "objects before=$before after_down=$after functions_left=$fn readers_left=$rd"
[ "$before" = 6 ] && [ "$after" = 0 ] && [ "$fn" = 0 ] && [ "$rd" = 0 ] && echo "PASS down script removes every Phase 4 object and reader"
# the base data is untouched
$P -d $DOWN_DB -c "select set_config('app.system_bypass','true',false)" -c "select count(*) from site_drawings" | tail -1 | sed 's/^/site_drawings after down: /'
# re-apply
$P -d $DOWN_DB -f P01_mapping_and_functions.sql >/dev/null 2>&1; export READER_PW=$(python3 -c "import secrets;print(secrets.token_hex(16))")
$P -d $DOWN_DB -f P03_views.sql; $P -d $DOWN_DB -v reader=p4_reader_pilot -v slug=syn-m4-pilot -v conn_limit=5 -f P02_register_reader.sql >/dev/null; $P -d $DOWN_DB -f P03_views.sql
echo "PASS P01..P03 re-apply cleanly after the down script"
$P -d $DOWN_DB -f P01_mapping_and_functions.sql >/dev/null 2>&1; $P -d $DOWN_DB -f P03_views.sql && echo "PASS P01 and P03 are idempotent (second run)"
$P -d postgres -c "DROP DATABASE IF EXISTS $DOWN_DB"
