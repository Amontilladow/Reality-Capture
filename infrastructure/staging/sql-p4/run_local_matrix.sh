#!/usr/bin/env bash
# BI Phase 4 / S1: rebuild a throwaway LOCAL database from a local scratch template, apply P01..P03 with two synthetic readers,
# and run the isolation matrix. Needs: a local PostgreSQL 16 on 127.0.0.1 (template database with the synthetic data from
# infrastructure/staging/sql/010,015), OWNER_USER/OWNER_PW for its owner, and a Python with psycopg2. Passwords are generated
# per run and never printed. Refuses any non-local host.
set -euo pipefail
cd "$(dirname "$0")"
: "${DB_HOST:=127.0.0.1}" "${DB_PORT:=55433}" "${TEMPLATE_DB:=m4os_scratch}" "${DB_NAME:=m4os_p4}" "${PY:=python3}"
[ "$DB_HOST" = 127.0.0.1 ] || { echo "local only"; exit 2; }
export PGPASSWORD="$OWNER_PW"; P="psql -h $DB_HOST -p $DB_PORT -U $OWNER_USER -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB_NAME" -c "CREATE DATABASE $DB_NAME TEMPLATE $TEMPLATE_DB"
$P -d "$DB_NAME" -f P01_mapping_and_functions.sql 2>&1 | grep -v NOTICE || true
READER_PW=$(python3 -c "import secrets;print(secrets.token_hex(16))"); READER2_PW=$(python3 -c "import secrets;print(secrets.token_hex(16))"); export READER_PW READER2_PW
$P -d "$DB_NAME" -v reader=p4_reader_pilot -v slug=syn-m4-pilot -v conn_limit=5 -f P02_register_reader.sql
READER_PW="$READER2_PW" $P -d "$DB_NAME" -v reader=p4_reader_other -v slug=syn-other-co -v conn_limit=5 -f P02_register_reader.sql
$P -d "$DB_NAME" -f P03_views.sql
export DB_HOST DB_PORT DB_NAME; export PARITY_DB="$TEMPLATE_DB"; "$PY" -I isolation_matrix_p4.py
