"""Load tests for the BI service through Superset's own API. Synthetic data only; NOT predictive of production volumes.

Two profiles, chosen with LOAD_PROFILE:
  legacy (default; what the staging container runs at start-up, behaviour unchanged): 1/4/8 parallel forced (uncached) chart queries.
  vu     (Phase 4, S1): virtual-user model. Each virtual user behaves like a browser: it opens a dashboard (all of its charts are
         requested together, at most LOAD_BROWSER_PARALLEL in flight, as a browser limits connections per host), waits for the whole
         dashboard, "thinks" for a random time, then opens another dashboard or refreshes. Levels 8/12/20/30 users by default and
         four cache scenarios: cold, warm, mixed, refresh (every user forces a refresh at the same moment: the worst case).
No secret is printed. docs/staging/BI_LOAD_TEST_PLAN.md says what a run can and cannot prove.

vu settings (environment): LOAD_LEVELS=8,12,20,30  LOAD_SCENARIOS=cold,warm,mixed,refresh  LOAD_DURATION_S=120 (measurement window per
level and scenario)  LOAD_THINK_MIN_S=10  LOAD_THINK_MAX_S=40  LOAD_THINK_SCALE=1.0 (use <1 only to speed up a local functional test)
LOAD_BROWSER_PARALLEL=6  LOAD_REQUEST_TIMEOUT_S=60  LOAD_MIXED_COLD_SHARE=0.2  LOAD_TARGET_P95_S=10 and LOAD_TARGET_ERROR_RATE=0 (the
evaluation targets printed next to the result; they are working numbers, not agreed service levels)  LOAD_USER=viewer|admin (viewer
needs SUPERSET_VIEWER_PASSWORD)  LOAD_REPORT_PATH (optional JSON output)  LOAD_MONITOR=1 (default; needs the Superset app importable)."""
import json, os, random, statistics, threading, time
import requests
from concurrent.futures import ThreadPoolExecutor

class InternalSession(requests.Session):
    def request(self, *a, **k):
        for ck in self.cookies: ck.secure = False
        return super().request(*a, **k)

# LOAD_BASE_URL lets the external runner (load_runner.py) point the same code at the staging URL; unset, behaviour is unchanged.
BASE = (os.environ.get("LOAD_BASE_URL") or f"http://127.0.0.1:{os.environ.get('PORT', '8088')}").rstrip("/")
PROFILE = os.environ.get("LOAD_PROFILE", "legacy")

def login(user, password):
    s = InternalSession()
    r = s.post(f"{BASE}/api/v1/security/login", json={"username": user, "password": password, "provider": "db", "refresh": True}, timeout=20)
    r.raise_for_status()
    s.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    s.headers.update({"X-CSRFToken": s.get(f"{BASE}/api/v1/security/csrf_token/").json()["result"], "Referer": BASE})
    return s

def clone(s):
    """A second browser for the same person: its own cookie jar and connection pool, the same credentials."""
    c = InternalSession(); c.headers.update(s.headers)
    for ck in s.cookies: c.cookies.set(ck.name, ck.value, domain=ck.domain, path=ck.path)
    return c

class Monitor:
    """Counts bi_reader sessions that are running a statement, from inside the Superset app (same engine settings as the service)."""
    def __init__(self): self.peak = 0; self.stop = False; self.ok = False
    def start(self):
        if os.environ.get("LOAD_MONITOR", "1") != "1": return
        from superset.app import create_app
        app = create_app()
        def run():
            with app.app_context():
                from sqlalchemy import text
                from superset import db
                from superset.models.core import Database
                d = db.session.query(Database).filter_by(database_name="M4OS BI (staging)").one()
                with d.get_sqla_engine() as eng:
                    self.ok = True
                    while not self.stop:
                        try:
                            with eng.connect() as c:
                                n = c.execute(text("select count(*) from pg_stat_activity where usename like 'bi\\_reader%' and pid <> pg_backend_pid() and state <> 'idle'")).scalar()
                                self.peak = max(self.peak, n)
                        except Exception: pass
                        time.sleep(0.05)
        threading.Thread(target=run, daemon=True).start(); time.sleep(3)

def pct(sorted_vals, p):
    return sorted_vals[min(len(sorted_vals) - 1, max(0, int(round(p * len(sorted_vals) + 0.5)) - 1))] if sorted_vals else 0.0

def legacy(S):
    charts = S.get(f"{BASE}/api/v1/chart/?q=" + json.dumps({"page_size": 100}).replace(" ", "")).json()["result"]
    qcs = []
    for c in charts:
        qc = S.get(f"{BASE}/api/v1/chart/{c['id']}").json()["result"].get("query_context")
        if qc:
            q = json.loads(qc); q["force"] = True; qcs.append(q)
    mon = Monitor(); mon.start()
    def one(q):
        a = time.time(); x = S.post(f"{BASE}/api/v1/chart/data", json=q, timeout=60); return time.time() - a, x.status_code
    for workers in (1, 4, 8):
        lat = []; bad = 0; t0 = time.time()
        with ThreadPoolExecutor(workers) as ex:
            for dt, code in ex.map(one, qcs * 3):
                lat.append(dt); bad += code != 200
        lat.sort()
        print(f"LOAD | workers={workers} requests={len(lat)} errors={bad} total={time.time()-t0:.1f}s avg={statistics.mean(lat)*1000:.0f}ms p95={lat[int(len(lat)*0.95)-1]*1000:.0f}ms max={lat[-1]*1000:.0f}ms")
    mon.stop = True; time.sleep(0.5)
    print(f"LOAD | peak simultaneous active bi_reader sessions seen by the monitor (excluding itself): {mon.peak} (role limit 5)")

# ── virtual-user profile ─────────────────────────────────────────────────────────────────────────────────────────────────
def dashboards(S):
    """[(dashboard id, title, [query contexts])]: the chart queries of every dashboard, exactly as the browser sends them."""
    out = []
    for d in S.get(f"{BASE}/api/v1/dashboard/?q=" + json.dumps({"page_size": 100}).replace(" ", "")).json()["result"]:
        qcs, seen = [], set()
        for c in S.get(f"{BASE}/api/v1/dashboard/{d['id']}/charts").json()["result"]:
            if c["id"] in seen: continue
            seen.add(c["id"]); qc = S.get(f"{BASE}/api/v1/chart/{c['id']}").json()["result"].get("query_context")
            if qc: qcs.append(json.loads(qc))
        if qcs: out.append((d["id"], d.get("dashboard_title", str(d["id"])), qcs))
    return out

class Stats:
    def __init__(self): self.lock = threading.Lock(); self.dash = []; self.chart = []; self.codes = {}; self.refused = 0; self.timeouts = 0; self.loads = 0; self.exc = {}; self.retries = 0; self.active = 0; self.peak_active = 0
    def begin(self):
        with self.lock:
            self.active += 1; self.peak_active = max(self.peak_active, self.active)
    def end(self):
        with self.lock: self.active -= 1
    def chart_done(self, dt, code, text=""):
        with self.lock:
            self.chart.append(dt); self.codes[code] = self.codes.get(code, 0) + 1
            if code == 0: self.exc[text] = self.exc.get(text, 0) + 1
            if code != 200 and "too many connections" in text: self.refused += 1
            if code == 0: self.timeouts += 1
    def dash_done(self, dt, ok):
        with self.lock: self.dash.append(dt); self.loads += 1

def view_dashboard(session, qcs, force, st, parallel, timeout):
    t0 = time.time(); ok = True
    def one(q):
        st.begin()
        try: return _one(q)
        finally: st.end()
    def _one(q):
        q = dict(q); q["force"] = bool(force); a = time.time()
        for attempt in (1, 2):
            try:
                x = session.post(f"{BASE}/api/v1/chart/data", json=q, timeout=timeout); st.chart_done(time.time() - a, x.status_code, x.text[:300] if x.status_code != 200 else "")
                return x.status_code == 200
            except requests.ConnectionError as e:
                # A connection the server closed while this "browser" was thinking (idle keep-alive) fails on first use. A real browser
                # opens a new connection and repeats the request, so one repeat is made and counted separately; a second failure is an error.
                if attempt == 1 and ("RemoteDisconnected" in repr(e) or "Connection aborted" in repr(e) or "Connection reset" in repr(e)):
                    with st.lock: st.retries += 1
                    session.close(); continue
                st.chart_done(time.time() - a, 0, type(e).__name__); return False
            except requests.RequestException as e:
                st.chart_done(time.time() - a, 0, type(e).__name__); return False
        return False
    with ThreadPoolExecutor(parallel) as ex:
        ok = all(list(ex.map(one, qcs)))
    st.dash_done(time.time() - t0, ok)

def run_level(base_session, dashes, users, scenario, duration, st, mon, abort=None):
    parallel = int(os.environ.get("LOAD_BROWSER_PARALLEL", "6")); timeout = float(os.environ.get("LOAD_REQUEST_TIMEOUT_S", "60"))
    tmin, tmax = float(os.environ.get("LOAD_THINK_MIN_S", "10")), float(os.environ.get("LOAD_THINK_MAX_S", "40")); scale = float(os.environ.get("LOAD_THINK_SCALE", "1.0"))
    cold_share = float(os.environ.get("LOAD_MIXED_COLD_SHARE", "0.2"))
    end = time.time() + duration; barrier = threading.Barrier(users) if scenario == "refresh" else None
    def vu(i):
        rnd = random.Random(1000 + i); sess = clone(base_session)
        (abort.wait if abort else time.sleep)(rnd.uniform(0, min(2.0, tmin * scale + 0.5)))       # users do not all arrive in the same millisecond (except in "refresh")
        while time.time() < end and not (abort and abort.is_set()):
            _, _, qcs = dashes[rnd.randrange(len(dashes))]
            if scenario == "cold": force = True
            elif scenario == "warm": force = False
            elif scenario == "mixed": force = rnd.random() < cold_share
            else:
                force = True
                try: barrier.wait(timeout=max(5, tmax * scale + 30))      # everybody presses "refresh" together
                except threading.BrokenBarrierError: pass
            if abort and abort.is_set(): break
            view_dashboard(sess, qcs, force, st, parallel, timeout)
            (abort.wait if abort else time.sleep)(rnd.uniform(tmin, tmax) * scale)
        if barrier is not None: barrier.abort()
    if abort is not None and barrier is not None:
        threading.Thread(target=lambda: (abort.wait(duration + 60), barrier.abort()), daemon=True).start()   # an abort must not leave users parked at the barrier
    with ThreadPoolExecutor(users) as ex:
        list(ex.map(vu, range(users)))

def vu_profile(base):
    levels = [int(x) for x in os.environ.get("LOAD_LEVELS", "8,12,20,30").split(",")]
    scenarios = [x.strip() for x in os.environ.get("LOAD_SCENARIOS", "cold,warm,mixed,refresh").split(",")]
    duration = float(os.environ.get("LOAD_DURATION_S", "120")); tp95 = float(os.environ.get("LOAD_TARGET_P95_S", "10")); terr = float(os.environ.get("LOAD_TARGET_ERROR_RATE", "0"))
    dashes = dashboards(base)
    if not dashes: raise SystemExit("LOAD | no dashboards with chart queries found")
    print(f"LOAD | profile=vu dashboards={len(dashes)} charts_per_dashboard={[len(d[2]) for d in dashes]} levels={levels} scenarios={scenarios} window={duration:.0f}s/run")
    mon = Monitor(); mon.start(); report = []
    for scenario in scenarios:
        for users in levels:
            if scenario == "warm":                                   # prime the cache once, then measure cache hits only
                for _, _, qcs in dashes: view_dashboard(base, qcs, True, Stats(), 4, 60)
            st = Stats(); mon.peak = 0; t0 = time.time()
            run_level(base, dashes, users, scenario, duration, st, mon)
            wall = time.time() - t0; dl = sorted(st.dash); cl = sorted(st.chart); n = len(cl); errs = sum(v for k, v in st.codes.items() if k != 200)
            rate = errs / n if n else 1.0
            row = dict(scenario=scenario, users=users, dashboard_loads=st.loads, chart_requests=n, errors=errs, refused_at_connection_limit=st.refused, timeouts=st.timeouts,
                       dashboard_avg_s=round(statistics.mean(dl), 2) if dl else None, dashboard_p50_s=round(pct(dl, .5), 2), dashboard_p95_s=round(pct(dl, .95), 2), dashboard_max_s=round(dl[-1], 2) if dl else None,
                       chart_avg_ms=round(statistics.mean(cl) * 1000) if cl else None, chart_p95_ms=round(pct(cl, .95) * 1000), charts_per_s=round(n / wall, 2),
                       peak_active_bi_reader_sessions=mon.peak if mon.ok else None, stale_connection_repeats=st.retries, http_codes=st.codes, client_exceptions=st.exc)
            verdict = "WITHIN" if (dl and row["dashboard_p95_s"] <= tp95 and rate <= terr) else "EXCEEDS"
            row["against_working_target"] = verdict; report.append(row)
            print("LOAD | " + " ".join(f"{k}={v}" for k, v in row.items() if k not in ("http_codes", "client_exceptions")) + f" http={st.codes} client_exceptions={st.exc}")
    mon.stop = True; time.sleep(0.5)
    print(f"LOAD | targets used for the WITHIN/EXCEEDS label: dashboard p95 <= {tp95}s and error rate <= {terr}. They are working numbers, not agreed service levels, and one run on synthetic data proves nothing about production.")
    if os.environ.get("LOAD_REPORT_PATH"):
        with open(os.environ["LOAD_REPORT_PATH"], "w") as f: json.dump(report, f, indent=1)

if __name__ == "__main__":
    if PROFILE == "vu" and os.environ.get("LOAD_ALLOW_IN_PROCESS") != "1":
        # The first staging run showed that generating this load inside the Superset container starves its single Gunicorn worker.
        raise SystemExit("LOAD | profile=vu must not run inside the Superset container. Use infrastructure/staging/superset/load_runner.py from a separate process (set LOAD_ALLOW_IN_PROCESS=1 only for a local functional test).")
    if os.environ.get("LOAD_USER", "admin") == "viewer" and os.environ.get("SUPERSET_VIEWER_PASSWORD"):
        S = login(os.environ.get("SUPERSET_VIEWER_USER", "m4os_bi_viewer"), os.environ["SUPERSET_VIEWER_PASSWORD"])
    else:
        S = login(os.environ.get("SUPERSET_ADMIN_USER", "m4os_bi_admin"), os.environ["SUPERSET_ADMIN_PASSWORD"])
    legacy(S) if PROFILE == "legacy" else vu_profile(S)
