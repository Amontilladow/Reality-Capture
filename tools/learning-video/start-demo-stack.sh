#!/usr/bin/env bash
# Starts the LOCAL demo stack used to record the Learning Center videos.
# Local only: Postgres 16, Redis, moto (S3 mock), API, IFC worker, GIS service, web.
# Never point this at production. Assumes apps/*/.env.local already exist (see .env.example).
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
pg_ctlcluster 16 main start 2>/dev/null || true
redis-server --daemonize yes --dir /tmp >/dev/null
nohup moto_server -p 9000 > /tmp/moto.log 2>&1 &
sleep 3
python3 - <<'PY'
import boto3
s=boto3.client('s3',endpoint_url='http://127.0.0.1:9000',aws_access_key_id='minioadmin',aws_secret_access_key='minioadmin',region_name='us-east-1')
try: s.create_bucket(Bucket='engineeringos')
except Exception as e: print('bucket:', e)
PY
cd "$ROOT"
nohup pnpm --filter api dev > /tmp/api.log 2>&1 &
nohup pnpm --filter ifc-service dev > /tmp/ifc.log 2>&1 &
nohup pnpm --filter web dev --host 127.0.0.1 > /tmp/web.log 2>&1 &
cd "$ROOT/apps/adm-gis-prep"
PYTHONPATH=src nohup "${GIS_PYTHON:-python3}" -m uvicorn m4adm.service:app --host 127.0.0.1 --port 8002 > /tmp/gis.log 2>&1 &
echo "Waiting for services..."; sleep 40
curl -s -o /dev/null -w "api %{http_code}\n" http://127.0.0.1:3000/api/v1/health
curl -s -o /dev/null -w "web %{http_code}\n" http://127.0.0.1:5173/
echo "NOTE: moto is in-memory. After a restart, re-upload demo files (PDFs, IFC) with the seed scripts."
