#!/bin/sh
# Starts Superset. Superset opens one database connection per running query (no pool), so one worker with 4 threads means at most 4 concurrent bi_reader connections, inside the role's limit of 5, then provisions it.
set -e
PORT="${PORT:-8088}"
superset db upgrade
superset fab create-admin --username "${SUPERSET_ADMIN_USER:-m4os_bi_admin}" --firstname M4OS --lastname Admin \
  --email "${SUPERSET_ADMIN_EMAIL:-bi-admin@m4os.invalid}" --password "$SUPERSET_ADMIN_PASSWORD" >/dev/null 2>&1 || echo "admin user already exists"
superset init
gunicorn --bind "0.0.0.0:${PORT}" --workers 1 --threads 4 --timeout 60 --limit-request-line 4094 --access-logfile - "superset.app:create_app()" &
GPID=$!
( python /app/m4os/provision.py 2>&1 | sed 's/^/[provision] /' ; python /app/m4os/roles.py 2>&1 | sed 's/^/[roles] /' ; python /app/m4os/isolation_tests.py 2>&1 | sed 's/^/[isolation] /' ; python /app/m4os/load_test.py 2>&1 | sed 's/^/[load] /' ) &
wait $GPID
