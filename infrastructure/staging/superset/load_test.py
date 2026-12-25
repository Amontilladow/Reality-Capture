"""Concurrent dashboard-style load through Superset's own API, with forced (uncached) queries, to measure latency and the number
of simultaneous bi_reader connections. Synthetic data only; not predictive of production volumes. No secrets printed."""
import json, os, statistics, threading, time
import requests
from concurrent.futures import ThreadPoolExecutor

class InternalSession(requests.Session):
    def request(self, *a, **k):
        for ck in self.cookies: ck.secure = False
        return super().request(*a, **k)

BASE = f"http://127.0.0.1:{os.environ.get('PORT', '8088')}"
S = InternalSession()
r = S.post(f"{BASE}/api/v1/security/login", json={"username": os.environ.get("SUPERSET_ADMIN_USER", "m4os_bi_admin"), "password": os.environ["SUPERSET_ADMIN_PASSWORD"], "provider": "db", "refresh": True}, timeout=20)
S.headers["Authorization"] = "Bearer " + r.json()["access_token"]
S.headers.update({"X-CSRFToken": S.get(f"{BASE}/api/v1/security/csrf_token/").json()["result"], "Referer": BASE})
charts = S.get(f"{BASE}/api/v1/chart/?q=" + json.dumps({"page_size": 100}).replace(" ", "")).json()["result"]
qcs = []
for c in charts:
    qc = S.get(f"{BASE}/api/v1/chart/{c['id']}").json()["result"].get("query_context")
    if qc:
        q = json.loads(qc); q["force"] = True; qcs.append(q)

from superset.app import create_app
app = create_app()
peak = [0]; stop = [False]
def monitor():
    with app.app_context():
        from sqlalchemy import text
        from superset import db
        from superset.models.core import Database
        d = db.session.query(Database).filter_by(database_name="M4OS BI (staging)").one()
        with d.get_sqla_engine() as eng:
            while not stop[0]:
                try:
                    with eng.connect() as c:
                        n = c.execute(text("select count(*) from pg_stat_activity where usename='bi_reader' and state <> 'idle'")).scalar()
                        peak[0] = max(peak[0], n)
                except Exception: pass
                time.sleep(0.05)
threading.Thread(target=monitor, daemon=True).start(); time.sleep(3)

def one(q):
    a = time.time(); x = S.post(f"{BASE}/api/v1/chart/data", json=q, timeout=60); return time.time() - a, x.status_code
for workers in (1, 4, 8):
    lat = []; bad = 0; t0 = time.time()
    with ThreadPoolExecutor(workers) as ex:
        for dt, code in ex.map(one, qcs * 3):
            lat.append(dt); bad += code != 200
    lat.sort()
    print(f"LOAD | workers={workers} requests={len(lat)} errors={bad} total={time.time()-t0:.1f}s avg={statistics.mean(lat)*1000:.0f}ms p95={lat[int(len(lat)*0.95)-1]*1000:.0f}ms max={lat[-1]*1000:.0f}ms")
stop[0] = True; time.sleep(0.5)
print(f"LOAD | peak simultaneous active bi_reader sessions seen by the monitor (excluding itself): {peak[0]} (role limit 5)")
